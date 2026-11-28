# Neura AI: setup guide

This takes about 30–45 minutes. You need:

- a Google account
- a free Cloudflare account
- a GitHub account
- an Anthropic API key
- an ElevenLabs API key

Install **Node.js 20 or newer** on your computer for the one-time setup.

Where you see `syamkpa`, use your own GitHub username.

---

## 1. Put the code on GitHub

1. Create a new repository, for example `neura-ai`. A public repository is fine, because it contains no secrets (all keys stay in Cloudflare). If you want it private, GitHub Pages needs a paid GitHub plan.
2. Upload this whole folder, or push it with git:

   ```bash
   git init && git add . && git commit -m "Neura AI"
   git branch -M main
   git remote add origin https://github.com/syamkpa/neura-ai.git
   git push -u origin main
   ```
3. In the repository, go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.

Your app address will be `https://syamkpa.github.io/neura-ai/`. The *origin* (used below) is `https://syamkpa.github.io`, without the `/neura-ai` part.

## 2. Create the Google sign-in client ID

1. Open <https://console.cloud.google.com/> and create a project (for example "Neura AI").
2. Go to **APIs & Services → OAuth consent screen**:
   - Choose **External**.
   - App name: "Neura AI". Add your email as support and developer contact.
   - Scopes: leave the defaults (email, profile, openid).
   - Publish the app, or keep it in "Testing" and add each user's Gmail under *Test users*.
3. Go to **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type: **Web application**.
   - **Authorised JavaScript origins**: `https://syamkpa.github.io` and `http://localhost:8080` (the second is for local testing).
   - No redirect URIs are needed.
4. Copy the **Client ID**. It ends with `.apps.googleusercontent.com`.

## 3. Create the Cloudflare database

```bash
cd worker
npm install
npx wrangler login                 # opens the browser to sign in to Cloudflare
npx wrangler d1 create neura-db    # prints a database_id
```

Open `worker/wrangler.toml` and fill in:

| Setting | Value |
|---|---|
| `database_id` | the id printed above |
| `ALLOWED_ORIGINS` | `https://syamkpa.github.io` |
| `ADMIN_EMAIL` | your Gmail address. It becomes Super Administrator the first time you sign in. |
| `GOOGLE_CLIENT_ID` | the client ID from step 2 |
| `TZ_OFFSET_MINUTES` | `180` for Bahrain (used for daily limits and streaks) |

Then create the tables:

```bash
npm run db:init
```

## 4. Add the API keys (secrets)

```bash
npx wrangler secret put ANTHROPIC_API_KEY     # paste your key when asked
npx wrangler secret put ELEVENLABS_API_KEY
```

Optional:

- `GEMINI_API_KEY` or `OPENAI_API_KEY`, as fallback or alternative brains.
- `ELEVENLABS_VOICE_FEMALE` and `ELEVENLABS_VOICE_MALE`, default voice IDs used until you choose voices in Administration.

Secrets are stored encrypted by Cloudflare. They never appear in the code, the browser or GitHub.

## 5. Deploy the API

```bash
npx wrangler deploy
```

It prints a URL like `https://neura-ai-api.<your-subdomain>.workers.dev`. Check it by opening `<that URL>/api/public` in a browser. You should see `"appName":"Neura AI"`.

## 6. Connect the web app to the API

Choose **one** of these:

- **Simplest:** edit `web/config.js` and replace the `apiBase` URL with your Worker URL, then commit and push.
- **Or:** in GitHub go to **Settings → Secrets and variables → Actions → Variables** and add `NEURA_API_BASE` = your Worker URL. The Pages workflow writes `config.js` for you.

If you use a custom domain for the Worker instead of `*.workers.dev`, also add it to `connect-src` in `web/index.html`.

**Optional automatic Worker deploys.** In GitHub **Settings → Secrets → Actions**, add:

- `CLOUDFLARE_API_TOKEN` (create it in Cloudflare → My Profile → API Tokens, using the *Edit Cloudflare Workers* template plus D1 edit permission)
- `CLOUDFLARE_ACCOUNT_ID`
- `ANTHROPIC_API_KEY`
- `ELEVENLABS_API_KEY`

After that, every push that changes `worker/` runs the tests and redeploys.

## 7. First sign-in

1. Open `https://syamkpa.github.io/neura-ai/` and sign in with the Google account you set as `ADMIN_EMAIL`.
2. Go to **Administration → Voices → Load my ElevenLabs voices**, add a few voices (female and male), and choose **Save voice list**.
3. Go to **Administration → Users & access** and add family or team members by their Gmail address.
4. Check **Administration → Limits & features**. The defaults are 150 AI messages, 15,000 voice characters and 4 coaching sessions per user per day, with a $15 monthly budget.

Done. Users open the same link, choose **Sign in with Google**, and get in only if you've approved them.

---

## Run it on your own computer (optional)

```bash
cd worker
cp .dev.vars.example .dev.vars        # DEV_LOGIN and MOCK_AI let you test without Google or AI keys
npm run db:init:local
npx wrangler dev                       # API on http://localhost:8787

# in a second terminal
cd web && python3 -m http.server 8080  # app on http://localhost:8080
```

With `MOCK_AI=true`, replies are clearly labelled development placeholders. Remove that line and add real keys to `.dev.vars` to test with real AI and voice. `DEV_LOGIN` and `MOCK_AI` are refused whenever `ENVIRONMENT=production`.

## Updating

Edit, commit and push. GitHub Pages republishes the web app automatically. For the Worker, run `npx wrangler deploy`, or let the workflow do it if you set up step 6. The schema file only adds missing tables, so `npm run db:init` is always safe to re-run.
