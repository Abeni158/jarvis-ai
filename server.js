require('dotenv').config();
const express = require('express');
const path = require('path');
const bcrypt = require('bcryptjs');
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');

const db = require('./db');
const { askAI, crossCheck, proposeDailySkill } = require('./providers');
const { pushSkillsToGitHub, pullSkillsFromGitHub } = require('./github-sync');

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;
const PIN = process.env.JARVIS_PIN || '';
const PIN_HASH = PIN ? bcrypt.hashSync(PIN, 8) : null;

const keys = {
  groq: process.env.GROQ_API_KEY || '',
  gemini: process.env.GEMINI_API_KEY || '',
  openrouter: process.env.OPENROUTER_API_KEY || ''
};

const github = {
  token: process.env.GITHUB_TOKEN || '',
  repo: process.env.GITHUB_REPO || '' // format: "yourusername/your-repo"
};

// ---------- Auth (optional PIN lock) ----------
app.get('/api/auth/status', (req, res) => {
  res.json({ pinRequired: !!PIN_HASH });
});

app.post('/api/auth/verify', (req, res) => {
  if (!PIN_HASH) return res.json({ ok: true });
  const { pin } = req.body;
  const ok = pin && bcrypt.compareSync(pin, PIN_HASH);
  res.json({ ok: !!ok });
});

// ---------- Status: which providers are live ----------
app.get('/api/status', (req, res) => {
  res.json({
    providers: {
      groq: !!keys.groq,
      gemini: !!keys.gemini,
      openrouter: !!keys.openrouter
    },
    demoMode: !keys.groq && !keys.gemini && !keys.openrouter,
    memoryCount: db.getAllMemory().length,
    skillCount: db.getAllSkills().length
  });
});

// ---------- Chat ----------
// Body: { history: [{role, content}, ...] }
app.post('/api/chat', async (req, res) => {
  const { history } = req.body;
  if (!Array.isArray(history) || history.length === 0) {
    return res.status(400).json({ error: 'history is required' });
  }
  const lastUserMsg = [...history].reverse().find(m => m.role === 'user');
  if (!lastUserMsg) return res.status(400).json({ error: 'no user message found' });

  // Step 1: check its own memory + skills first (transparent, shown in response)
  const memoryHits = db.searchMemory(lastUserMsg.content, 3);
  const skillHits = db.getAllSkills().filter(s => {
    const q = lastUserMsg.content.toLowerCase();
    return q.includes(s.name.toLowerCase().split(' ')[0]) ||
      s.description.toLowerCase().split(' ').some(w => w.length > 3 && q.includes(w));
  }).slice(0, 3);

  try {
    if (!keys.groq && !keys.gemini && !keys.openrouter) {
      return res.json({
        reply: "I'm in demo mode — no API key configured yet. Add a GROQ_API_KEY (or Gemini/OpenRouter) to your .env file and restart the server to bring me online.",
        provider: 'demo',
        memoryUsed: [],
        skillsUsed: []
      });
    }

    const result = await askAI({ history, memoryContext: memoryHits, skillContext: skillHits, keys });

    // Step 2: save this exchange to memory (the "learning")
    const saved = db.addMemory({
      question: lastUserMsg.content,
      answer: result.text,
      provider: result.provider,
      model: result.model,
      tags: extractTags(lastUserMsg.content)
    });

    if (skillHits.length) skillHits.forEach(s => db.bumpSkillUsage(s.id));

    res.json({
      reply: result.text,
      provider: result.provider,
      model: result.model,
      memoryUsed: memoryHits.map(m => ({ id: m.id, question: m.question })),
      skillsUsed: skillHits.map(s => ({ id: s.id, name: s.name })),
      memoryId: saved.id
    });
  } catch (err) {
    if (err.message === 'NO_KEYS') {
      return res.json({ reply: 'No API keys configured yet.', provider: 'demo', memoryUsed: [], skillsUsed: [] });
    }
    res.status(502).json({ error: 'All configured AI providers failed.', detail: err.message });
  }
});

// ---------- Cross-check an answer with a second model (the self-improvement loop) ----------
app.post('/api/crosscheck', async (req, res) => {
  const { question, answer } = req.body;
  if (!question || !answer) return res.status(400).json({ error: 'question and answer required' });
  const review = await crossCheck({ question, answer, keys });
  res.json({ review });
});

// ---------- Memory ----------
app.get('/api/memory', (req, res) => res.json(db.getAllMemory()));
app.delete('/api/memory/:id', (req, res) => {
  db.deleteMemory(req.params.id);
  res.json({ ok: true });
});

// ---------- Skills (things JARVIS has "learned" and can reuse) ----------
app.get('/api/skills', (req, res) => res.json(db.getAllSkills()));

app.post('/api/skills', (req, res) => {
  const { name, description, language, code, sourceQuestion } = req.body;
  if (!name || !code) return res.status(400).json({ error: 'name and code are required' });
  const skill = db.addSkill({ name, description: description || '', language: language || 'python', code, sourceQuestion: sourceQuestion || '' });
  res.json(skill);
});

app.delete('/api/skills/:id', (req, res) => {
  db.deleteSkill(req.params.id);
  res.json({ ok: true });
});

// ---------- Execute code — ALWAYS requires explicit confirm from the client ----------
// This runs locally, on your own machine, in a temp file, with a timeout.
// It is not remote and only runs when you click "Run" in the UI.
app.post('/api/execute', (req, res) => {
  const { language, code, confirmed, skillId } = req.body;
  if (!confirmed) {
    return res.status(400).json({ error: 'Execution requires explicit confirmation (confirmed: true).' });
  }
  if (!code || typeof code !== 'string') {
    return res.status(400).json({ error: 'code is required' });
  }

  const supported = { python: { cmd: 'python3', ext: '.py' }, node: { cmd: 'node', ext: '.js' } };
  const runner = supported[language];
  if (!runner) {
    return res.status(400).json({ error: `Unsupported language "${language}". Supported: python, node.` });
  }

  const tmpFile = path.join(os.tmpdir(), `jarvis_${Date.now()}${runner.ext}`);
  fs.writeFileSync(tmpFile, code);

  execFile(runner.cmd, [tmpFile], { timeout: 10000, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
    fs.unlink(tmpFile, () => {});
    if (skillId) db.bumpSkillUsage(skillId);
    if (err) {
      return res.json({ ok: false, stdout, stderr: stderr || err.message });
    }
    res.json({ ok: true, stdout, stderr });
  });
});

// ---------- GitHub backup/sync for the skill library ----------
app.get('/api/github/status', (req, res) => {
  res.json({ configured: !!(github.token && github.repo), repo: github.repo || null });
});

app.post('/api/github/push', async (req, res) => {
  try {
    const result = await pushSkillsToGitHub({ token: github.token, repo: github.repo, skills: db.getAllSkills() });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(502).json({ ok: false, error: err.message });
  }
});

app.post('/api/github/pull', async (req, res) => {
  try {
    const skills = await pullSkillsFromGitHub({ token: github.token, repo: github.repo });
    // merge, skipping duplicates by name
    const existingNames = new Set(db.getAllSkills().map(s => s.name));
    let added = 0;
    skills.forEach(s => {
      if (!existingNames.has(s.name)) {
        db.addSkill({ name: s.name, description: s.description, language: s.language, code: s.code });
        added++;
      }
    });
    res.json({ ok: true, added, total: skills.length });
  } catch (err) {
    res.status(502).json({ ok: false, error: err.message });
  }
});

// ---------- Daily skill: JARVIS proposes one new skill per day, never auto-applied ----------
app.get('/api/daily-skill', async (req, res) => {
  const state = db.getState();
  const today = new Date().toISOString().slice(0, 10);

  // already generated today? return the most recent pending one instead of calling the AI again
  if (state.lastDailySkillDate === today) {
    const pending = db.getProposedSkills().find(s => s.status === 'pending');
    return res.json({ alreadyGeneratedToday: true, proposal: pending || null });
  }

  if (!keys.groq && !keys.gemini && !keys.openrouter) {
    return res.json({ alreadyGeneratedToday: false, proposal: null, error: 'No API key configured yet.' });
  }

  try {
    const recentQuestions = db.getAllMemory().slice(0, 15).map(m => m.question);
    const existingSkillNames = db.getAllSkills().map(s => s.name);
    const draft = await proposeDailySkill({ recentQuestions, existingSkillNames, keys });
    const proposal = db.addProposedSkill(draft);
    db.setState({ lastDailySkillDate: today });
    res.json({ alreadyGeneratedToday: false, proposal });
  } catch (err) {
    res.status(502).json({ error: 'Could not generate a daily skill.', detail: err.message });
  }
});

app.get('/api/proposed-skills', (req, res) => res.json(db.getProposedSkills()));

app.post('/api/proposed-skills/:id/approve', (req, res) => {
  const proposal = db.getProposedSkills().find(s => s.id === req.params.id);
  if (!proposal) return res.status(404).json({ error: 'not found' });
  db.updateProposedSkillStatus(proposal.id, 'approved');
  const skill = db.addSkill({
    name: proposal.name,
    description: proposal.description,
    language: proposal.language,
    code: proposal.code,
    sourceQuestion: '(daily self-proposed skill)'
  });
  res.json({ ok: true, skill });
});

app.post('/api/proposed-skills/:id/dismiss', (req, res) => {
  db.updateProposedSkillStatus(req.params.id, 'dismissed');
  res.json({ ok: true });
});

function extractTags(text) {
  return text
    .toLowerCase()
    .split(/\W+/)
    .filter(w => w.length > 3)
    .slice(0, 6);
}

app.listen(PORT, () => {
  console.log(`\nJARVIS is online → http://localhost:${PORT}\n`);
  console.log(`✓ Groq:        ${keys.groq ? 'connected' : 'not configured'}`);
  console.log(`✓ Gemini:      ${keys.gemini ? 'connected' : 'not configured'}`);
  console.log(`✓ OpenRouter:  ${keys.openrouter ? 'connected' : 'not configured'}`);
  console.log(`✓ PIN lock:    ${PIN_HASH ? 'enabled' : 'disabled'}\n`);
});
