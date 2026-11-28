# Running costs

Hosting is free: GitHub Pages plus Cloudflare's free Workers and D1 plans, which are enough for a small private group. Check Cloudflare's current free-plan limits if your usage grows.

The pay-per-use parts:

| Service | Default | Notes |
|---|---|---|
| Claude Haiku 5.5 | all AI slots | About $0.10 per million input tokens and $0.50 per million output tokens (Anthropic pricing page). A typical chat turn uses a few thousand tokens, so a fraction of a cent. |
| Web search | only for "current" questions | Anthropic bills $10 per 1,000 searches. Capped at 2 per reply; can be switched off. |
| ElevenLabs Flash v2.5 | voice replies | The cheapest and fastest ElevenLabs model (0.5 credit per character). **Usually the biggest cost.** |
| ElevenLabs v3 | Malayalam voice replies only | Costs more per character than Flash. |
| ElevenLabs Scribe | listening | Billed per hour of audio; small. |

## Ways to keep it cheap

- Keep `claude-haiku-5-5` in every slot (the default).
- Keep **Voice replies** on but short. Replies are spoken in short sentences, and `maxSpokenReplyChars` caps them.
- Lower `voiceCharsPerDay` for users who mostly listen.
- Set a **monthly budget**. Everything stops cleanly when it's reached.
- Turn off `liveSearch` if you don't need current events.
- Watch **Administration → Usage & cost** and the ElevenLabs character balance on the Overview page.
