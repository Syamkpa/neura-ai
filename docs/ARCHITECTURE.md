# Architecture

## Components

- **Web app (`web/`)**: static HTML, CSS and ES modules served by GitHub Pages, with no build step. A hash router (`js/app.js`) loads one view per page. All text is inserted with `textContent` (no `innerHTML`), and a Content-Security-Policy restricts scripts to the site itself and Google Sign-In.
- **Worker (`worker/src/`)**: a single Cloudflare Worker that serves the JSON and streaming API.
  - `auth.js`: Google ID-token verification (RS256 against Google's keys, plus issuer, audience, expiry and verified email), the allow-list, bearer sessions (only SHA-256 hashes are stored), roles, rate limiting and the audit log.
  - `ai.js`: provider adapters (Anthropic Messages, Gemini `streamGenerateContent`, OpenAI Chat Completions), routing with fallback, usage metering, JSON extraction with one repair attempt, smart routing and the live-search trigger.
  - `voice.js`: ElevenLabs text-to-speech (streamed MP3) and Scribe speech-to-text (word timestamps and log-probabilities), plus limits.
  - `companion.js`: context assembly (personality, user context, summary, memories, voice style, crisis instruction), streaming, rolling summaries and memory extraction.
  - `coach.js`: session state machine, scripted assessments, plan generation, reports, assignments, streaks, achievements and progress aggregation.
  - `metrics.js` and `scoring.js`: deterministic speech metrics plus the rubric-based weighted scoring.
  - `memory.js`: per-experience memories with keyword relevance ranking.
  - `admin.js`: users, usage, configuration, prompts, audit and health.
- **D1** (`schema.sql`): 22 tables covering users, sessions, preferences, consents, conversations, messages, memories, coach profiles, lessons, sessions, messages, exercises, assessments, reports, assignments, achievements, usage, audit, errors, config, prompts and rate limits.

## A voice turn

1. The browser captures the microphone (echo cancellation, noise suppression and auto-gain on) through an AudioWorklet.
2. Voice-activity detection runs on 20 ms frames with an adaptive noise floor and keeps ~400 ms of pre-roll. Silence ends the turn: 0.85 s for Companion, 1.5 s for Coach.
3. The audio is encoded as 16 kHz WAV and sent to `/api/voice/stt`. ElevenLabs Scribe returns text, language and word timings. The audio is then discarded.
4. An echo guard ignores transcripts that match what Neura just said.
5. The text goes to `/api/companion/chat` or `/api/coach/sessions/:id/turn`, which streams server-sent events (`meta`, `delta`, `source`, `done`).
6. The browser splits the stream into sentences. Each sentence is sent to `/api/voice/tts` as soon as it's complete, and played in order while the next one is fetched.
7. While Neura speaks, the microphone stays in *guard* mode. A stronger threshold held for 300 ms counts as the user interrupting (barge-in): playback stops, the request is aborted, and the user's speech is captured.

## Coaching flow

- **Initial assessment** (scripted, no AI cost per question): 4 intake questions, then 4 benchmark tasks (introduction, read-aloud, challenge story, opinion). These are scored together, saved as the baseline, and used to generate a 12-lesson, 4-week plan.
- **Lesson** stages: review → explain → demonstrate → practise → correct → apply → assess → feedback → assignment. The model ends messages with hidden markers (`[[EXERCISE]]`, `[[NEXT]]`, `[[END]]`) that the server strips from the stream and uses to advance the stage. The learner can also choose *Next stage*.
- Answers given in practice-type stages are stored as **exercises** with metrics. When feedback begins, the exercises are scored (preferring the assess stage), so the spoken feedback quotes the same numbers as the report.
- **Progress assessments** reuse the same benchmark task set, with read-aloud passages rotated between equivalent texts, so scores are comparable over time.

## Scoring

| Skill | Weight | How it's measured |
|---|---:|---|
| Fluency | 15% | 60% measured (fillers per 100 words, long pauses per minute, repetitions) + 40% rubric. Voice only. |
| Grammar | 15% | 50% rubric + 50% error rate (errors per 100 words, from quoted corrections) |
| Vocabulary | 10% | 70% rubric + 30% moving type-token ratio |
| Pronunciation | 15% | Intelligibility: read-aloud word accuracy (60%) + recognition confidence (40%). Voice only. |
| Speaking clarity | 10% | Rubric |
| Sentence formation | 10% | Rubric |
| Confidence indicators | 10% | 50% observable measures (fillers, pauses, hedging, unfinished sentences) + 50% rubric |
| Speaking pace | 5% | Words per minute; 115–160 scores 100. Voice only. |
| Organisation | 5% | Rubric |
| Effectiveness | 5% | Rubric |

- Rubric levels (1–10) use fixed anchors and come from the assessment model with instructions not to inflate scores. Corrections must quote the learner's own words.
- Skills without enough evidence (for example voice-only skills after typed answers, or fewer than about 25 words) are **not assessed**. The overall score is then re-weighted over the skills that were measured, and the report says which were skipped.
