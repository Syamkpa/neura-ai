// Neura AI web app configuration — public values only (no secrets here).
// apiBase: the URL of your Cloudflare Worker (printed by `npx wrangler deploy`).
window.NEURA_CONFIG = {
  apiBase: location.hostname === "localhost" ? "http://localhost:8787" : "https://neura-ai-api.YOUR-SUBDOMAIN.workers.dev",
};
