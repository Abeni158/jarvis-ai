const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');
const MEMORY_FILE = path.join(DATA_DIR, 'memory.json');
const SKILLS_FILE = path.join(DATA_DIR, 'skills.json');
const PROPOSED_FILE = path.join(DATA_DIR, 'proposed_skills.json');
const STATE_FILE = path.join(DATA_DIR, 'state.json');

function ensureStore() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(MEMORY_FILE)) fs.writeFileSync(MEMORY_FILE, '[]');
  if (!fs.existsSync(SKILLS_FILE)) fs.writeFileSync(SKILLS_FILE, '[]');
  if (!fs.existsSync(PROPOSED_FILE)) fs.writeFileSync(PROPOSED_FILE, '[]');
  if (!fs.existsSync(STATE_FILE)) fs.writeFileSync(STATE_FILE, '{}');
}

function readJSON(file) {
  ensureStore();
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch {
    return [];
  }
}

function writeJSON(file, data) {
  ensureStore();
  // atomic-ish write: write to temp then rename
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

// ---------- Memory ----------
// Each memory entry: { id, question, answer, provider, model, tags, createdAt }
function getAllMemory() {
  return readJSON(MEMORY_FILE);
}

function addMemory(entry) {
  const all = getAllMemory();
  const record = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    createdAt: new Date().toISOString(),
    ...entry
  };
  all.unshift(record);
  // cap memory file size so it doesn't grow forever
  const capped = all.slice(0, 2000);
  writeJSON(MEMORY_FILE, capped);
  return record;
}

// Very simple keyword-overlap search — no embeddings needed, works offline.
function searchMemory(query, limit = 3) {
  const all = getAllMemory();
  const qWords = new Set(
    query.toLowerCase().split(/\W+/).filter(w => w.length > 2)
  );
  if (qWords.size === 0) return [];

  const scored = all.map(entry => {
    const text = (entry.question + ' ' + (entry.tags || []).join(' ')).toLowerCase();
    const words = new Set(text.split(/\W+/).filter(w => w.length > 2));
    let overlap = 0;
    for (const w of qWords) if (words.has(w)) overlap++;
    return { entry, score: overlap / qWords.size };
  });

  return scored
    .filter(s => s.score >= 0.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(s => s.entry);
}

// ---------- Skills ----------
// Each skill: { id, name, description, language, code, timesUsed, createdAt, sourceQuestion }
function getAllSkills() {
  return readJSON(SKILLS_FILE);
}

function addSkill(skill) {
  const all = getAllSkills();
  const record = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    createdAt: new Date().toISOString(),
    timesUsed: 0,
    ...skill
  };
  all.unshift(record);
  writeJSON(SKILLS_FILE, all);
  return record;
}

function bumpSkillUsage(id) {
  const all = getAllSkills();
  const idx = all.findIndex(s => s.id === id);
  if (idx >= 0) {
    all[idx].timesUsed = (all[idx].timesUsed || 0) + 1;
    all[idx].lastUsedAt = new Date().toISOString();
    writeJSON(SKILLS_FILE, all);
    return all[idx];
  }
  return null;
}

function deleteSkill(id) {
  const all = getAllSkills().filter(s => s.id !== id);
  writeJSON(SKILLS_FILE, all);
}

function deleteMemory(id) {
  const all = getAllMemory().filter(m => m.id !== id);
  writeJSON(MEMORY_FILE, all);
}

// ---------- Proposed skills (the "daily learning" queue — never auto-applied) ----------
function getProposedSkills() {
  return readJSON(PROPOSED_FILE);
}

function addProposedSkill(skill) {
  const all = getProposedSkills();
  const record = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    createdAt: new Date().toISOString(),
    status: 'pending', // pending | approved | dismissed
    ...skill
  };
  all.unshift(record);
  writeJSON(PROPOSED_FILE, all.slice(0, 200));
  return record;
}

function updateProposedSkillStatus(id, status) {
  const all = getProposedSkills();
  const idx = all.findIndex(s => s.id === id);
  if (idx >= 0) {
    all[idx].status = status;
    writeJSON(PROPOSED_FILE, all);
    return all[idx];
  }
  return null;
}

// ---------- Small key/value app state (e.g. last date the daily skill ran) ----------
function getState() {
  ensureStore();
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8'));
  } catch {
    return {};
  }
}

function setState(partial) {
  const current = getState();
  const merged = { ...current, ...partial };
  writeJSON(STATE_FILE, merged);
  return merged;
}

module.exports = {
  getAllMemory,
  addMemory,
  searchMemory,
  deleteMemory,
  getAllSkills,
  addSkill,
  bumpSkillUsage,
  deleteSkill,
  getProposedSkills,
  addProposedSkill,
  updateProposedSkillStatus,
  getState,
  setState
};
