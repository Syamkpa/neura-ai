# Troubleshooting

| Problem | Fix |
|---|---|
| Login page says "isn't connected to its server" | Set `apiBase` in `web/config.js` (or the `NEURA_API_BASE` variable) to your Worker URL. |
| "Google Sign-In isn't configured" | Set `GOOGLE_CLIENT_ID` in `wrangler.toml` and redeploy the Worker. |
| Google button error `origin_mismatch` | Add your exact Pages origin (`https://<user>.github.io`) to *Authorised JavaScript origins* in Google Cloud. |
| "Origin not allowed" / CORS error in the console | `ALLOWED_ORIGINS` in `wrangler.toml` must exactly match the origin (no trailing slash, no path). Redeploy. |
| "Your access request has been sent" | That Google account isn't approved yet. Approve it in Administration → Users & access. |
| "… is not configured yet" | The API key for that service is missing. Run `npx wrangler secret put …`, then check Administration → System health. |
| Microphone does nothing | Allow microphone access for the site in the browser. The page must be HTTPS (GitHub Pages is). On iPhone, tap the mic button (audio needs a tap to start). |
| Neura hears itself / stops talking by itself | Use headphones, or turn off **Let me interrupt** in Settings. |
| Voice cuts me off while I think | The Coach waits 1.5 s of silence and Companion 0.85 s. Pause less mid-sentence, or type. |
| "limit is reached" | A daily limit or the monthly budget was hit. Raise it in Administration → Limits (or on the user's row). |
| No voice for Malayalam replies | Check that `ttsModels.ml` is `eleven_v3` and that your ElevenLabs plan includes it. |
| Errors after editing prompts | Activate the previous version, or choose **Use built-in default**. |
| See server logs | `npx wrangler tail` streams live logs; Administration → Security log shows stored errors. |
