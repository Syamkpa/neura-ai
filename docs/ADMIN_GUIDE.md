# Administrator guide

Open **Administration** from the menu. On a phone, it's under **Profile → Open Administration**. Only administrators see it.

## Roles

| Role | Can do |
|---|---|
| **Super Administrator** (the `ADMIN_EMAIL` account) | Everything below, plus: assign roles, change models, voices, limits, features and prompts |
| **Administrator** | Add, approve, suspend and deactivate regular users; set their limits; view usage, cost, security log and health |
| **Authorised user** | Use the experiences you enabled for them; manage their own settings, memory and data |

Administrators **never see conversation or coaching content**. Only counts and costs are shown.

## Users & access

- **Add a user:** enter their Google (Gmail) address, choose a role, and switch Companion and/or Coach on. They sign in with Google; no password is created.
- **Access requests:** if someone unknown signs in, they appear at the top of the list as *pending*. Set their status to **active** to approve them. To stop recording unknown sign-ins, set `accessRequests` to `false` in Limits & features.
- **Suspend / deactivate:** signs the user out on every device immediately. Their data stays until you or they delete it.
- **Per-user limits:** open *Limits* on a user's row. Leave a field empty to use the default.

## Voices

1. Choose **Load my ElevenLabs voices**, preview each one, and **Add** the voices you want to offer (for example two female and two male).
2. Rename them to something friendly if you like, then choose **Save voice list**.
3. **Voice model per language:** `eleven_flash_v2_5` is the cheapest and fastest, and covers English, Hindi, Tamil and Arabic. Malayalam needs `eleven_v3`, which is slower and costs more.

Only offer voices you're licensed to use: ElevenLabs' own library voices, or voices you created or own.

## AI models

- **Routing** has five slots:
  - `companion`: everyday chat
  - `companionDeep`: complex questions, picked automatically
  - `coach`: lessons
  - `assessment`: scoring
  - `utility`: summaries and memory

  Each slot is a list. The first model whose provider has an API key is used; the rest are automatic fallbacks.
- The cheapest sensible setup is `claude-haiku-5-5` everywhere (the default). For better coaching feedback, put `claude-sonnet-5-5` first in `coach` and `assessment`. It costs about 20× more per token, but is still cheap per session.
- **Pricing** is only used for the cost estimates on the dashboard.

## Limits & features

- The default daily limits (messages, voice characters, listening seconds, coaching sessions) apply to everyone without a personal limit.
- **Monthly budget (USD):** all paid requests stop when the estimated monthly cost reaches it. Users see a clear message, and you see warnings at the *warn at* percentage.
- `liveSearch` turns live web search on or off. It's only used for questions about current events, and Anthropic bills it per search.
- `maxSpokenReplyChars` caps how much of each reply is spoken aloud, as a cost guard.
- **Voice & search pricing:** set `ttsPer1kChars` to your ElevenLabs plan's real price per 1,000 characters so estimates match your bill.

## Prompts (AI personalities)

Each experience shows the active personality text. Edit it, describe the change, and **Publish as new version**. You can roll back with **Activate** on an older version or **Use built-in default**. Keep the scientific, secular and safety sections unless you mean to change them.

## Security log & health

- The security log records sign-ins, failed or blocked sign-ins, access requests, user changes, configuration changes and data deletions.
- Health shows the database response time and which integrations have keys.
- The Worker runs a daily clean-up of expired sessions and old rate-limit and error records.
