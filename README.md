# Neura AI

**Intelligence That Understands You.** · Developed by SK

Neura AI is a private, voice-first AI app with two separate experiences:

- **Neura Companion**: a scientifically minded, emotionally aware conversation partner. You can talk hands-free or type. It answers questions, helps think through problems, checks live sources for current events, and supports English, Malayalam, Hindi, Tamil, Arabic and mixed-language speech.
- **Neura AI Communication Coach**: a structured trainer. It starts with a voice assessment, then builds a personal 4-week plan. Lessons run in stages (review → explain → demonstrate → practise → correct → apply → assess → feedback → assignment). It also offers role-plays, honest scoring, progress charts and session reports.

It is built to be **low-cost and simple to run**:

| Part | Runs on | Cost |
|---|---|---|
| Web app (`web/`) | GitHub Pages | Free |
| API (`worker/`) | One Cloudflare Worker | Free plan is enough for a handful of users |
| Database | Cloudflare D1 (SQLite) | Free plan |
| Sign-in | Google (Gmail) accounts you approve | Free |
| AI brain | Claude Haiku 5.5 by default (Gemini / OpenAI optional) | Pay per use, very low |
| Voice | ElevenLabs Flash v2.5 (speech) + Scribe (listening) | Your ElevenLabs plan |

There are no servers to maintain, no Docker and no Postgres.

## How it fits together

```
 Phone / laptop browser ──► GitHub Pages (web/: HTML, CSS, JS — no secrets)
        │  Google Sign-In (ID token)
        ▼
 Cloudflare Worker (worker/) ── verifies Google token, checks the allow-list, issues a session
        │   ├─ D1 database: users, conversations, memories, lessons, scores, usage, audit log
        │   ├─ Anthropic / Gemini / OpenAI (streaming replies, live web search when needed)
        │   └─ ElevenLabs (text-to-speech, speech-to-text with word timings)
        ▼
 API keys live only in the Worker as encrypted Cloudflare secrets.
```

## Folders

```
web/                 GitHub Pages site (vanilla JS modules, no build step)
  config.js          ← the only file you edit: your Worker URL
  js/voice.js        microphone, voice-activity detection, barge-in, sentence-by-sentence speech
  js/views/          Home, Companion, Coach, Session, Progress, Report, History, Settings, Profile, Admin
worker/              Cloudflare Worker API
  wrangler.toml      ← edit: D1 id, your GitHub Pages origin, admin email, Google client ID
  schema.sql         database schema (safe to re-run)
  src/               auth, ai, voice, companion, coach, scoring, metrics, memory, admin
  test/              unit tests (vitest) + end-to-end API smoke test
.github/workflows/   automatic deploys of web app and Worker on push
docs/                admin guide, architecture, security, costs, testing, troubleshooting
```

## Get started

Follow **[SETUP.md](SETUP.md)**. It's a step-by-step guide of about 30–45 minutes: Google client ID, Cloudflare D1, API keys, deploy, first sign-in.

Then read **[docs/ADMIN_GUIDE.md](docs/ADMIN_GUIDE.md)** to add users, choose voices and set limits.

## What's included

- Google sign-in restricted to approved accounts. Unknown accounts show up as access requests. Sessions are checked on every request, so suspending someone signs them out immediately.
- Roles: Super Administrator (SK), Administrator and Authorised User. Each user can be given Companion and/or Coach.
- Hands-free voice: automatic speech detection, interruption (barge-in), an echo guard, a live transcript, mute controls, male/female voice choice and speed. You can switch between voice and typing at any time.
- Companion: separate personality and memory; smart routing to a deeper model for complex questions; live web search with sources only when a question needs current information; rolling conversation summaries; private mode.
- Coach: intake plus 4 benchmark tasks (including read-aloud for pronunciation), an AI-generated personal plan, 7 session types, 18 role-play scenarios, correction modes, daily assignments, streaks and achievements.
- Scoring: the 10 weighted skills from the spec. Measured indicators (pace, pauses, fillers, recognition accuracy) are combined with a fixed rubric. Anything that can't be measured is marked **not assessed** and never guessed.
- Progress dashboard: overall trend, 8 skill trends, baseline-vs-current radar, weekly/monthly tables, practice activity, achievements, lessons, recommendations, date filters, CSV export, printable reports.
- Memory: separate for Companion and Coach. Users can view, edit, delete, clear and disable it. Companion memory is off until the user turns it on.
- Admin: users and access, usage and estimated cost, ElevenLabs character balance, voice catalogue, model routing, pricing, limits, budget, versioned prompts, security log, error log, health.
- Privacy: raw audio is never stored. Users can export or delete their own data. Admin screens never show conversation content.

## Known limitations (honest list)

- **Voice latency** is measured, not promised. Each turn goes speech → text → AI → speech. Replies are spoken sentence by sentence as they stream, which usually feels conversational, but it isn't as instant as Gemini Live or ChatGPT Voice. Test on your own network.
- **Pronunciation** is an *intelligibility estimate* (read-aloud word accuracy plus recognition confidence). It isn't phoneme-level analysis.
- **Malayalam voice replies** need ElevenLabs `eleven_v3`, which is slower and costs more than Flash v2.5. Malayalam speech recognition and Malayalam text replies work normally.
- Conversation data in D1 is encrypted at rest by Cloudflare, but not separately encrypted by the app. Administrators can't see it in the app, but the Cloudflare account owner technically could.
- Vocal tone/emotion analysis is not implemented. Emotional awareness comes from the words and context only.
- In the browser, the session token is kept in `localStorage`. A strict Content-Security-Policy is applied to reduce cross-site scripting risk.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/SECURITY.md](docs/SECURITY.md) for details.
