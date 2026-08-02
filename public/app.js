const state = {
  history: [],
  pendingExec: null // { code, language, skillId }
};

// ---------- Lock screen ----------
async function initLock() {
  const res = await fetch('/api/auth/status');
  const { pinRequired } = await res.json();
  if (!pinRequired) {
    document.getElementById('app').classList.remove('hidden');
    boot();
    return;
  }
  document.getElementById('lockScreen').classList.remove('hidden');
  document.getElementById('unlockBtn').addEventListener('click', tryUnlock);
  document.getElementById('pinInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') tryUnlock();
  });
}

async function tryUnlock() {
  const pin = document.getElementById('pinInput').value;
  const res = await fetch('/api/auth/verify', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin })
  });
  const { ok } = await res.json();
  if (ok) {
    document.getElementById('lockScreen').classList.add('hidden');
    document.getElementById('app').classList.remove('hidden');
    boot();
  } else {
    document.getElementById('lockError').textContent = 'Incorrect PIN';
  }
}

// ---------- Boot ----------
function boot() {
  refreshStatus();
  initTabs();
  initChat();
  initVoice();
  initModal();
  initDailySkill();
  initGithubSync();
  loadMemory();
  loadSkills();
  registerServiceWorker();
}

async function refreshStatus() {
  const res = await fetch('/api/status');
  const data = await res.json();
  const dot = document.getElementById('statusDot');
  if (data.demoMode) {
    dot.classList.add('offline');
    dot.title = 'Demo mode — no API key configured';
  } else {
    dot.classList.add('online');
    const live = Object.entries(data.providers).filter(([, v]) => v).map(([k]) => k).join(', ');
    dot.title = `Connected: ${live}`;
  }
}

// ---------- Tabs ----------
function initTabs() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(btn.dataset.tab + 'Tab').classList.add('active');
      if (btn.dataset.tab === 'memory') loadMemory();
      if (btn.dataset.tab === 'skills') loadSkills();
    });
  });
}

// ---------- Chat ----------
function initChat() {
  const form = document.getElementById('chatForm');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const input = document.getElementById('chatInput');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    addMessage('user', text);
    state.history.push({ role: 'user', content: text });
    await sendChat();
  });
}

function addMessage(role, content, meta) {
  const wrap = document.createElement('div');
  wrap.className = `msg ${role}`;
  wrap.innerHTML = renderContent(content);
  if (meta) {
    const m = document.createElement('span');
    m.className = 'meta';
    m.textContent = meta;
    wrap.appendChild(m);
  }
  document.getElementById('messages').appendChild(wrap);
  document.getElementById('messages').scrollTop = 1e9;
  return wrap;
}

// Detect fenced code blocks and attach Run / Save-as-skill buttons
function renderContent(text) {
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return escaped.replace(/```(\w+)?\n([\s\S]*?)```/g, (match, lang, code) => {
    const language = (lang || '').toLowerCase();
    const runnable = language === 'python' || language === 'py' || language === 'node' || language === 'js' || language === 'javascript';
    const id = 'code_' + Math.random().toString(36).slice(2, 9);
    setTimeout(() => attachCodeControls(id, code, runnable ? normalizeLang(language) : null), 0);
    return `<pre id="${id}">${code}</pre>` +
      (runnable ? `<div data-controls-for="${id}"></div>` : '');
  });
}

function normalizeLang(l) {
  if (l === 'py') return 'python';
  if (l === 'js' || l === 'javascript') return 'node';
  return l;
}

function attachCodeControls(id, code, language) {
  if (!language) return;
  const pre = document.getElementById(id);
  if (!pre) return;
  const controls = document.querySelector(`[data-controls-for="${id}"]`);
  if (!controls) return;

  const runBtn = document.createElement('button');
  runBtn.className = 'run-btn';
  runBtn.textContent = `▶ Run this ${language} code`;
  runBtn.onclick = () => openConfirm(code, language, null);

  const saveBtn = document.createElement('button');
  saveBtn.className = 'save-skill-btn';
  saveBtn.textContent = '💾 Save as skill';
  saveBtn.onclick = () => saveAsSkill(code, language);

  controls.appendChild(runBtn);
  controls.appendChild(saveBtn);
}

async function sendChat() {
  const thinking = document.getElementById('thinking');
  thinking.classList.remove('hidden');
  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ history: state.history })
    });
    const data = await res.json();
    thinking.classList.add('hidden');

    if (data.error) {
      addMessage('assistant', `Error: ${data.error}${data.detail ? '\n' + data.detail : ''}`);
      return;
    }

    let metaParts = [`via ${data.provider}${data.model ? ' (' + data.model + ')' : ''}`];
    if (data.memoryUsed && data.memoryUsed.length) metaParts.push(`recalled ${data.memoryUsed.length} past memory item(s)`);
    if (data.skillsUsed && data.skillsUsed.length) metaParts.push(`referenced skill: ${data.skillsUsed.map(s => s.name).join(', ')}`);

    addMessage('assistant', data.reply, metaParts.join(' · '));
    state.history.push({ role: 'assistant', content: data.reply });
    speak(data.reply);
  } catch (err) {
    thinking.classList.add('hidden');
    addMessage('assistant', `Connection error: ${err.message}`);
  }
}

// ---------- Confirm-before-run modal ----------
function initModal() {
  document.getElementById('confirmCancel').onclick = closeConfirm;
  document.getElementById('confirmRun').onclick = executeConfirmed;
  document.getElementById('confirmSave').onclick = () => {
    if (state.pendingExec) saveAsSkill(state.pendingExec.code, state.pendingExec.language);
    closeConfirm();
  };
}

function openConfirm(code, language, skillId) {
  state.pendingExec = { code, language, skillId };
  document.getElementById('confirmLang').textContent = language;
  document.getElementById('confirmCode').textContent = code;
  document.getElementById('execResult').classList.add('hidden');
  document.getElementById('confirmModal').classList.remove('hidden');
}

function closeConfirm() {
  document.getElementById('confirmModal').classList.add('hidden');
  state.pendingExec = null;
}

async function executeConfirmed() {
  if (!state.pendingExec) return;
  const { code, language, skillId } = state.pendingExec;
  const resultBox = document.getElementById('execResult');
  resultBox.classList.remove('hidden');
  resultBox.textContent = 'Running…';
  try {
    const res = await fetch('/api/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ language, code, confirmed: true, skillId })
    });
    const data = await res.json();
    resultBox.textContent = (data.stdout || '') + (data.stderr ? '\n[stderr]\n' + data.stderr : '') || '(no output)';
  } catch (err) {
    resultBox.textContent = 'Execution failed: ' + err.message;
  }
}

async function saveAsSkill(code, language) {
  const name = prompt('Name this skill (e.g. "resize images", "parse CSV"):');
  if (!name) return;
  const description = prompt('One-line description (optional):') || '';
  await fetch('/api/skills', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, description, language, code })
  });
  loadSkills();
}

// ---------- Memory tab ----------
async function loadMemory() {
  const res = await fetch('/api/memory');
  const items = await res.json();
  const list = document.getElementById('memoryList');
  list.innerHTML = '';
  if (!items.length) {
    list.innerHTML = '<div class="empty">Nothing remembered yet — start chatting.</div>';
    return;
  }
  items.forEach(m => {
    const div = document.createElement('div');
    div.className = 'list-item';
    div.innerHTML = `
      <div class="q">${escapeHtml(m.question)}</div>
      <div class="a">${escapeHtml(m.answer.slice(0, 220))}${m.answer.length > 220 ? '…' : ''}</div>
      <div class="row">
        <span>${new Date(m.createdAt).toLocaleString()} · ${m.provider || ''}</span>
        <button class="del" data-id="${m.id}">forget</button>
      </div>`;
    div.querySelector('.del').onclick = async () => {
      await fetch('/api/memory/' + m.id, { method: 'DELETE' });
      loadMemory();
    };
    list.appendChild(div);
  });
}

// ---------- Skills tab ----------
async function loadSkills() {
  const res = await fetch('/api/skills');
  const items = await res.json();
  const list = document.getElementById('skillsList');
  list.innerHTML = '';
  if (!items.length) {
    list.innerHTML = '<div class="empty">No skills saved yet. When JARVIS writes code you like, hit "Save as skill".</div>';
    return;
  }
  items.forEach(s => {
    const div = document.createElement('div');
    div.className = 'list-item';
    div.innerHTML = `
      <div class="q">${escapeHtml(s.name)} <span style="color:var(--text-dim);font-weight:400">(${s.language})</span></div>
      <div class="a">${escapeHtml(s.description || '')}</div>
      <pre style="margin-top:8px;max-height:120px;overflow:auto;">${escapeHtml(s.code)}</pre>
      <div class="row">
        <span>used ${s.timesUsed || 0}x · saved ${new Date(s.createdAt).toLocaleDateString()}</span>
        <span>
          <button class="run-btn" style="margin-top:0" data-run="${s.id}">▶ Run</button>
          <button class="del" data-id="${s.id}">delete</button>
        </span>
      </div>`;
    div.querySelector('[data-run]').onclick = () => openConfirm(s.code, s.language, s.id);
    div.querySelector('.del').onclick = async () => {
      await fetch('/api/skills/' + s.id, { method: 'DELETE' });
      loadSkills();
    };
    list.appendChild(div);
  });
}

// ---------- Daily skill ("learns one new thing a day") ----------
function initDailySkill() {
  document.getElementById('checkDailySkillBtn').addEventListener('click', fetchDailySkill);
  fetchDailySkill(); // check automatically once on load
}

async function fetchDailySkill() {
  const res = await fetch('/api/daily-skill');
  const data = await res.json();
  const card = document.getElementById('dailySkillCard');
  const body = document.getElementById('dailySkillBody');

  if (data.error) {
    card.classList.add('hidden');
    return;
  }
  if (!data.proposal) {
    card.classList.add('hidden');
    return;
  }

  const p = data.proposal;
  card.classList.remove('hidden');
  body.innerHTML = `
    <div class="q">${escapeHtml(p.name)} <span style="color:var(--text-dim);font-weight:400">(${p.language})</span></div>
    <div class="a">${escapeHtml(p.description || '')}</div>
    <pre>${escapeHtml(p.code)}</pre>
    <div class="actions">
      <button class="approve">Approve &amp; add to skills</button>
      <button class="dismiss">Not useful</button>
    </div>`;

  body.querySelector('.approve').onclick = async () => {
    await fetch(`/api/proposed-skills/${p.id}/approve`, { method: 'POST' });
    card.classList.add('hidden');
    loadSkills();
  };
  body.querySelector('.dismiss').onclick = async () => {
    await fetch(`/api/proposed-skills/${p.id}/dismiss`, { method: 'POST' });
    card.classList.add('hidden');
  };
}

// ---------- GitHub sync ----------
async function initGithubSync() {
  const statusEl = document.getElementById('githubStatus');
  const res = await fetch('/api/github/status');
  const data = await res.json();
  statusEl.textContent = data.configured
    ? `GitHub sync: connected to ${data.repo}`
    : 'GitHub sync: not configured (add GITHUB_TOKEN + GITHUB_REPO to .env)';

  document.getElementById('githubPushBtn').onclick = async () => {
    statusEl.textContent = 'Pushing…';
    try {
      const r = await fetch('/api/github/push', { method: 'POST' });
      const d = await r.json();
      statusEl.textContent = d.ok ? `Backed up ✓ (${d.url})` : `Push failed: ${d.error}`;
    } catch (e) {
      statusEl.textContent = 'Push failed: ' + e.message;
    }
  };

  document.getElementById('githubPullBtn').onclick = async () => {
    statusEl.textContent = 'Restoring…';
    try {
      const r = await fetch('/api/github/pull', { method: 'POST' });
      const d = await r.json();
      statusEl.textContent = d.ok ? `Restored ✓ (${d.added} new of ${d.total})` : `Pull failed: ${d.error}`;
      loadSkills();
    } catch (e) {
      statusEl.textContent = 'Pull failed: ' + e.message;
    }
  };
}

// ---------- PWA install support ----------
function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/service-worker.js').catch(() => {});
  }
}

function escapeHtml(str) {
  return (str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ---------- Voice (Web Speech API — runs in-browser, no server involved) ----------
function initVoice() {
  const micBtn = document.getElementById('micBtn');
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    micBtn.disabled = true;
    micBtn.title = 'Voice input not supported in this browser';
    return;
  }
  const recognition = new SpeechRecognition();
  recognition.lang = 'en-US';
  recognition.interimResults = false;

  let listening = false;
  micBtn.addEventListener('click', () => {
    if (listening) { recognition.stop(); return; }
    recognition.start();
    listening = true;
    micBtn.classList.add('recording');
  });
  recognition.onresult = e => {
    document.getElementById('chatInput').value = e.results[0][0].transcript;
  };
  recognition.onend = () => { listening = false; micBtn.classList.remove('recording'); };
  recognition.onerror = () => { listening = false; micBtn.classList.remove('recording'); };
}

function speak(text) {
  if (!window.speechSynthesis) return;
  // keep it short/off by default to avoid being annoying — uncomment to enable:
  // const utter = new SpeechSynthesisUtterance(text.replace(/```[\s\S]*?```/g, 'code block omitted.'));
  // window.speechSynthesis.speak(utter);
}

initLock();
