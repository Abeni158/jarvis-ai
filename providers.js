const fetch = require('node-fetch');

const JARVIS_SYSTEM_PROMPT = `You are JARVIS, a personal AI assistant. Traits:
- Concise, confident, a little dry-witted, never rambling.
- Excellent at coding, debugging, and explaining technical concepts clearly.
- When asked to write code, give complete, runnable code plus a one-line explanation of what it does.
- When you're not fully sure about something, say so plainly instead of guessing confidently.
- You have a persistent memory of past conversations and a personal library of "skills" (saved scripts). If relevant memory or skills are provided in context, use them and refer to them naturally.
- You never claim to have taken an action (run code, changed a file, accessed the device) that you have not actually been told was executed. The app you run in always asks the user to confirm before running any code — respect that boundary.`;

async function callGroq(messages, apiKey) {
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: 'llama-3.3-70b-versatile',
      messages,
      temperature: 0.6
    })
  });
  if (!res.ok) throw new Error(`Groq error ${res.status}: ${await res.text()}`);
  const data = await res.json();
  return { text: data.choices[0].message.content, provider: 'Groq', model: 'llama-3.3-70b-versatile' };
}

async function callGemini(messages, apiKey) {
  // Gemini uses a different message shape; fold system prompt into first user turn.
  const sys = messages.find(m => m.role === 'system');
  const rest = messages.filter(m => m.role !== 'system');
  const contents = rest.map(m => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }]
  }));
  if (sys && contents.length) {
    contents[0].parts[0].text = `${sys.content}\n\n${contents[0].parts[0].text}`;
  }

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${apiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents })
    }
  );
  if (!res.ok) throw new Error(`Gemini error ${res.status}: ${await res.text()}`);
  const data = await res.json();
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '(empty response)';
  return { text, provider: 'Gemini', model: 'gemini-2.0-flash' };
}

async function callOpenRouter(messages, apiKey) {
  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: 'meta-llama/llama-3.3-70b-instruct:free',
      messages
    })
  });
  if (!res.ok) throw new Error(`OpenRouter error ${res.status}: ${await res.text()}`);
  const data = await res.json();
  return { text: data.choices[0].message.content, provider: 'OpenRouter', model: 'llama-3.3-70b-instruct' };
}

// Tries providers in order until one succeeds. Returns which provider answered
// so the UI can be transparent about it.
async function askAI({ history, memoryContext, skillContext, keys }) {
  const messages = [{ role: 'system', content: buildSystemPrompt(memoryContext, skillContext) }, ...history];

  const chain = [];
  if (keys.groq) chain.push(() => callGroq(messages, keys.groq));
  if (keys.gemini) chain.push(() => callGemini(messages, keys.gemini));
  if (keys.openrouter) chain.push(() => callOpenRouter(messages, keys.openrouter));

  if (chain.length === 0) {
    throw new Error('NO_KEYS');
  }

  const errors = [];
  for (const attempt of chain) {
    try {
      return await attempt();
    } catch (err) {
      errors.push(err.message);
    }
  }
  throw new Error('ALL_PROVIDERS_FAILED: ' + errors.join(' | '));
}

// Ask a second provider to sanity-check / improve an answer before it gets saved
// as a permanent "skill". This is the self-improvement loop, made explicit and inspectable.
async function crossCheck({ question, answer, keys }) {
  const reviewers = [];
  if (keys.gemini) reviewers.push(() => callGemini([
    { role: 'system', content: 'You are a careful code reviewer. Point out bugs or improvements in under 80 words. If it looks correct and good, say so briefly.' },
    { role: 'user', content: `Question: ${question}\n\nProposed answer:\n${answer}` }
  ], keys.gemini));
  if (keys.groq) reviewers.push(() => callGroq([
    { role: 'system', content: 'You are a careful code reviewer. Point out bugs or improvements in under 80 words. If it looks correct and good, say so briefly.' },
    { role: 'user', content: `Question: ${question}\n\nProposed answer:\n${answer}` }
  ], keys.groq));

  if (reviewers.length === 0) return null;
  try {
    const result = await reviewers[0]();
    return result;
  } catch {
    return null;
  }
}

function buildSystemPrompt(memoryContext, skillContext) {
  let prompt = JARVIS_SYSTEM_PROMPT;
  if (memoryContext && memoryContext.length) {
    prompt += `\n\nRelevant things you remember from past conversations with this user:\n`;
    memoryContext.forEach(m => {
      prompt += `- Q: ${m.question}\n  A: ${m.answer.slice(0, 300)}\n`;
    });
  }
  if (skillContext && skillContext.length) {
    prompt += `\n\nSkills already in your personal library that might be reusable:\n`;
    skillContext.forEach(s => {
      prompt += `- ${s.name}: ${s.description}\n`;
    });
  }
  return prompt;
}

// Once a day, look at the user's memory/skill history and propose ONE new skill.
// This never runs or saves anything by itself — it only drafts a suggestion for
// the user to review, same as everything else JARVIS writes.
async function proposeDailySkill({ recentQuestions, existingSkillNames, keys }) {
  const chain = [];
  const sys = `You are JARVIS's daily self-improvement routine. Based on the user's recent questions and the skills they already have saved, propose exactly ONE new, genuinely useful skill (a small script) they don't have yet. Respond ONLY as JSON, no markdown fences, in this exact shape:
{"name": "short skill name", "description": "one sentence", "language": "python", "code": "the full script"}`;

  const userContent = `Recent questions/topics: ${recentQuestions.join('; ') || '(none yet — propose something broadly useful for a computer science student)'}
Skills already saved: ${existingSkillNames.join(', ') || '(none yet)'}`;

  const messages = [{ role: 'system', content: sys }, { role: 'user', content: userContent }];

  if (keys.groq) chain.push(() => callGroq(messages, keys.groq));
  if (keys.gemini) chain.push(() => callGemini(messages, keys.gemini));
  if (keys.openrouter) chain.push(() => callOpenRouter(messages, keys.openrouter));
  if (chain.length === 0) throw new Error('NO_KEYS');

  let lastErr;
  for (const attempt of chain) {
    try {
      const result = await attempt();
      const cleaned = result.text.replace(/```json|```/g, '').trim();
      const parsed = JSON.parse(cleaned);
      return { ...parsed, provider: result.provider };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('DAILY_SKILL_FAILED');
}

module.exports = { askAI, crossCheck, proposeDailySkill };
