# Security & privacy configuration

## What protects what

- **Sign-in:** Google Identity Services. The Worker verifies the ID token's RS256 signature against Google's published keys, the issuer, the audience (your client ID), the expiry and `email_verified`. Only allow-listed accounts with `status = active` get a session.
- **Sessions:** a random 256-bit bearer token is kept in the browser. Only its SHA-256 hash is stored. Sessions expire after 30 days, or after 7 days without use. Status is checked on every request, so suspension takes effect immediately.
- **CORS:** only the origins in `ALLOWED_ORIGINS` can call the API from a browser; requests from any other origin are rejected. The API uses bearer tokens (no cookies), which rules out CSRF.
- **Authorisation:** every query filters by the signed-in user's id, and admin routes check the role on the server. Automated tests cover reading another user's conversation or report, admin access by a regular user, and a suspended session.
- **Secrets:** stored only as Cloudflare Worker secrets. Nothing secret lives in the repository or the web app.
- **Rate limits:** sign-in (20 per 10 minutes per IP), chat, voice and coach turns per user per minute. Usage limits and the monthly budget are enforced before every paid call.
- **Prompt injection:** memories and learner text are labelled to the model as data, not instructions. Web search uses the provider's built-in tool, and sources are shown to the user.
- **Web app hardening:** the CSP allows scripts only from this site and Google Sign-In, with no inline scripts. All rendering uses `textContent`. `noindex` is set.
- **Audit:** sign-ins, failures, blocks, access requests, admin changes, configuration changes and data deletions are logged.

## Privacy controls for users

- Raw audio is never stored.
- Companion memory is **off by default**. Coach memory is on, and both can be switched off.
- Private mode (*Save Companion conversations* off) stores nothing from Companion chats.
- Users can view, edit and delete individual memories, clear history, export all their data as JSON, or delete everything.
- Turning memory and history on or off is recorded in `consents`.
- Companion and Coach data are stored separately. Emotional conversations are never used for scoring.

## Checklist before inviting others

- [ ] `ENVIRONMENT = "production"` in `wrangler.toml` (this disables the dev login and mock AI)
- [ ] `ALLOWED_ORIGINS` is exactly your GitHub Pages origin
- [ ] Google OAuth client allows only your Pages origin (and localhost if you test locally)
- [ ] Monthly budget and per-user limits are set
- [ ] Your Anthropic and ElevenLabs dashboards also have spending limits
- [ ] Cloudflare account has two-factor authentication on

## Rotating keys

Run `npx wrangler secret put <NAME>` with the new value, then revoke the old key at the provider. To sign everyone out, run `UPDATE sessions SET revoked = 1;` with `wrangler d1 execute neura-db --remote --command`.
