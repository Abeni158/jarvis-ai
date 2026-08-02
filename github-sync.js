const fetch = require('node-fetch');

const API = 'https://api.github.com';

function headers(token) {
  return {
    'Authorization': `Bearer ${token}`,
    'Accept': 'application/vnd.github+json',
    'User-Agent': 'jarvis-ai-local'
  };
}

// Pushes the current skills.json to <repo>/jarvis-skills-backup.json.
// Creates the file on first run, updates it (with correct sha) after that.
async function pushSkillsToGitHub({ token, repo, skills }) {
  if (!token || !repo) throw new Error('GITHUB_TOKEN and GITHUB_REPO must be set in .env');
  const filePath = 'jarvis-skills-backup.json';
  const url = `${API}/repos/${repo}/contents/${filePath}`;

  // check if file already exists, to get its sha (required for updates)
  let sha;
  const existing = await fetch(url, { headers: headers(token) });
  if (existing.ok) {
    const data = await existing.json();
    sha = data.sha;
  }

  const content = Buffer.from(JSON.stringify(skills, null, 2)).toString('base64');
  const body = {
    message: `JARVIS skills backup — ${new Date().toISOString()}`,
    content,
    ...(sha ? { sha } : {})
  };

  const res = await fetch(url, {
    method: 'PUT',
    headers: { ...headers(token), 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`GitHub push failed (${res.status}): ${text}`);
  }
  const result = await res.json();
  return { url: result.content.html_url };
}

// Pulls skills.json back down from the repo (e.g. after a fresh install / new phone).
async function pullSkillsFromGitHub({ token, repo }) {
  if (!token || !repo) throw new Error('GITHUB_TOKEN and GITHUB_REPO must be set in .env');
  const filePath = 'jarvis-skills-backup.json';
  const url = `${API}/repos/${repo}/contents/${filePath}`;

  const res = await fetch(url, { headers: headers(token) });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`GitHub pull failed (${res.status}): ${text}`);
  }
  const data = await res.json();
  const content = Buffer.from(data.content, 'base64').toString('utf-8');
  return JSON.parse(content);
}

module.exports = { pushSkillsToGitHub, pullSkillsFromGitHub };
