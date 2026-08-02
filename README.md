# JARVIS — Local AI Assistant (v2)

A local, single-user Jarvis-style assistant with:

- **Memory** — every chat gets saved locally and is checked before answering again, so it gets sharper over time.
- **Skill library** — code it writes that you like can be saved as a reusable "skill."
- **Multi-provider fallback** — Groq → Gemini → OpenRouter, whichever key you have set.
- **Cross-check** — optionally ask a second free model to review an answer before you trust it.
- **Confirm-before-run** — code only ever executes locally after you explicitly click "Run." Nothing runs automatically, nothing is remote.
- **Optional PIN lock** — restricts the app to you.
- **Voice input** via your browser's built-in speech recognition (no server involved).

Everything runs on your own machine. Your data never leaves it except the exact prompt sent to whichever AI provider you chose.

---

## 1. Install (any computer, or Termux on Android)

```bash
cd jarvis-ai
npm install
cp .env.example .env
```

Edit `.env` and add at least one key:

```
GROQ_API_KEY=your_key_here      # https://console.groq.com  (free, no card)
GEMINI_API_KEY=your_key_here    # https://aistudio.google.com/app/apikey (free)
OPENROUTER_API_KEY=your_key_here
JARVIS_PIN=1234                 # optional — leave blank to disable lock screen
```

Run it:

```bash
npm start
```

Open **http://localhost:3000** in your browser.

---

## 2. Running it on your Samsung S10+ via Termux

1. Install **Termux** from F-Droid (not the outdated Play Store version): https://f-droid.org/packages/com.termux/
2. In Termux:
   ```bash
   pkg update && pkg upgrade
   pkg install nodejs git python
   ```
3. Copy this project folder onto the phone (e.g. via `git clone` if you push it to a repo, or transfer the zip and `unzip` it in Termux).
4. `cd` into the folder and follow step 1 above.
5. Open `http://localhost:3000` in Chrome **on the same phone**.
6. Optional — install **Termux:Boot** (F-Droid) if you want the server to start automatically when your phone boots.

This gets you the full "Jarvis on my phone" experience — real Node.js, real Python execution for the code-running feature, no APK needed, and nothing requires root.

**A note on root:** this app doesn't need root and I've kept it that way on purpose. If you later want it to also trigger phone-level actions (screenshots, notifications, TTS, etc.), the right tool is the **Termux:API** add-on, which exposes those as explicit commands you call one at a time — not a blanket root grant to an always-on process. Happy to wire that in as a next step if you want it.

---

## 3. How the "learning" actually works

- Every question + answer is saved to `data/memory.json`.
- Before answering a new question, JARVIS does a keyword-overlap search over past memory and includes any relevant hits in its context — so it can reference things you've discussed before.
- When you save a piece of code as a **skill** (`data/skills.json`), that skill's name/description gets surfaced as available context on future related questions.
- The **Cross-check** button (wire it into any answer via `/api/crosscheck`) asks a second provider to review the first one's answer — a lightweight, transparent self-improvement loop. Nothing is auto-applied; you see the review and decide.

There's no hidden self-modifying code and no arbitrary command execution — the `/api/execute` endpoint only runs Python or Node, only in a temp file, only with a 10-second timeout, and **only** when the client sends `confirmed: true`, which the UI only does after you click "Run" in the modal.

---

## 4. Project structure

```
jarvis-ai/
  server.js       — Express server & API routes
  providers.js     — Groq / Gemini / OpenRouter calls + fallback + cross-check
  db.js            — JSON-file memory & skills storage
  public/
    index.html     — UI shell (chat / memory / skills tabs + confirm modal)
    style.css       — Jarvis-style dark theme
    app.js         — frontend logic, voice input, confirm-before-run flow
  data/            — created automatically: memory.json, skills.json
```

---

## 5. Troubleshooting

**"Demo mode active"** → no key in `.env` yet, or server wasn't restarted after adding one.

**All providers failing** → check the key is valid and pasted with no extra spaces/quotes; check internet connection.

**Code won't run** → only `python` and `node` fenced code blocks get a Run button. Make sure `python3` is installed (`pkg install python` in Termux, or it's preinstalled on most desktop Linux/Mac).

**Voice input greyed out** → your browser doesn't support the Web Speech API (Chrome works best; Firefox often doesn't).

---

## 6. Daily skill ("learns something new every day")

Once a day, JARVIS looks at your recent questions and existing skills, and proposes **one** new skill — a name, description, and script. It shows up as a card at the top of the Skills tab. You either:

- **Approve & add to skills** — saves it to your library (still needs a manual "Run" click to ever execute, same as anything else), or
- **Not useful** — dismisses it.

Nothing is generated more than once per day, and nothing is ever auto-run or auto-saved without you clicking a button. This is the honest version of "learns like a baby" — a standing suggestion loop, not autonomous code execution.

---

## 7. GitHub backup for your skill library

Set `GITHUB_TOKEN` and `GITHUB_REPO` in `.env` (see `.env.example`) and use the **⬆ Back up** / **⬇ Restore** buttons in the Skills tab. This pushes/pulls a `jarvis-skills-backup.json` file to a repo you own via the GitHub Contents API — useful if you switch phones or wipe Termux.

---

## 8. Getting a real `.apk` built via GitHub Actions

I can't compile Android apps in this chat — no SDK here. But GitHub's own servers have one, for free, on every push. This repo already includes `.github/workflows/build-apk.yml`, which builds the APK automatically and hands you a download link. No Android Studio, no local SDK, nothing installed on your phone or PC except a browser.

**Step 1 — Create the GitHub repo**
Go to https://github.com/new, name it (e.g. `jarvis-ai`), keep it **private** if you don't want the code public, click **Create repository**.

**Step 2 — Push this project to it**
From the `jarvis-ai` folder on your computer (or in Termux):
```bash
git init
git add .
git commit -m "JARVIS v2"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/jarvis-ai.git
git push -u origin main
```
(First push will ask you to log in — use a GitHub Personal Access Token as the password: https://github.com/settings/tokens, "repo" scope is enough.)

**Step 3 — Watch it build**
Go to your repo → the **Actions** tab. You'll see a run called "Build Android APK" already running (it triggers automatically on push). It takes 3–6 minutes.

**Step 4 — Download the APK**
When the run finishes (green check ✓), click into it → scroll to **Artifacts** → download `jarvis-debug-apk`. It's a `.zip` containing `app-debug.apk` — unzip it.

**Step 5 — Get it onto your phone**
Easiest: upload `app-debug.apk` to Google Drive (or email it to yourself), open it on your S10+, download it.

**Step 6 — Install it**
Tap the downloaded `.apk`. Android will warn about "unknown sources" — that's expected for anything not from the Play Store; go to Settings → allow install from that source when prompted, then Install.

**Step 7 — Run the actual brain**
The APK is just the front-end shell — it still needs your JARVIS server running to answer anything, same as before:
```bash
cd jarvis-ai
npm start
```
in Termux on the same phone (or `npx cap sync` / restart the app if you change the code). Then open the JARVIS app icon — it loads `http://127.0.0.1:3000` directly, so it only works while that server is running locally. Installing **Termux:Boot** (F-Droid) so the server auto-starts on boot makes this feel seamless.

**If the build fails:** open the failed run in the Actions tab and read the red step — almost always either a missing dependency (check `package.json` committed correctly) or a Gradle/SDK hiccup on GitHub's side (just click "Re-run jobs," it's usually transient). Paste me the error text and I'll fix it.

**Re-building after changes:** any `git push` to `main` re-triggers the workflow automatically — you always get a fresh APK from your latest code.

---

## 9. Other reasonable next steps (not built yet, easy to add)

- Streaming responses instead of waiting for the full reply
- Termux:API integration for real phone actions (screenshot, notifications, TTS) — added as explicit, individually-confirmed commands
- Export/import your memory + skills as a single JSON backup file (separate from the GitHub sync)
- Signing the APK for a proper release build instead of a debug build (debug works fine for personal use, just shows an "insecure" style warning on install — normal for unsigned apps)
