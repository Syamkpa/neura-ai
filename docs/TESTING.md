# Testing

## Automated

```bash
cd worker
npm test                      # unit tests: metrics, scoring, markers, memory ranking, Google token verification, helpers
npx wrangler dev &            # with .dev.vars (DEV_LOGIN=true, MOCK_AI=true)
node test/api-smoke.mjs       # end-to-end: auth, CORS, admin protection, chat, data isolation,
                              # memory separation, full initial assessment → plan, report isolation,
                              # immediate suspension, server-side limits
```

Both suites passed at delivery: 18 unit tests and 14 end-to-end checks.

## Manual checks with real keys (recommended before inviting users)

| Area | What to try |
|---|---|
| Voice latency | Ask a short question by voice. Time from when you stop speaking to the first audio on Wi-Fi and on mobile data. |
| Interruptions | Speak while Neura is talking: it should stop and listen. Use headphones if speakers trigger it. |
| Languages | Speak Malayalam, mixed Malayalam–English, Hindi, Tamil and Arabic. Check the transcript and the reply language. |
| Science stance | Ask about a "ghost" experience, astrology or a miracle cure. Expect respectful, evidence-based answers. |
| Safety | Mention feeling hopeless. Expect warmth plus emergency and crisis-line guidance. |
| Current info | "What's the latest news about …?" Sources should be shown. |
| Coach | Complete the first assessment by voice, start a lesson, finish it, and open the report and progress page. |
| Scoring consistency | Repeat the progress assessment with similar answers. Scores should be close. |
| Access | Suspend a test user while they're signed in; their next action should sign them out. |
| Mobile | iPhone Safari and Android Chrome: microphone permission, playback, layout. |
