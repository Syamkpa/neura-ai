// Application configuration with administrator overrides stored in D1 (table `config`).
import { parseJson } from "./util.js";

export const DEFAULTS = {
  /** Model routing. The first configured provider in each list is used; the rest are fallbacks. */
  routing: {
    companion: [
      { provider: "anthropic", model: "claude-haiku-5-5" },
      { provider: "gemini", model: "gemini-3.8-flash" },
      { provider: "openai", model: "gpt-6.1-sol" },
    ],
    companionDeep: [
      { provider: "anthropic", model: "claude-haiku-5-5" },
      { provider: "gemini", model: "gemini-3.8-flash" },
    ],
    coach: [
      { provider: "anthropic", model: "claude-haiku-5-5" },
      { provider: "gemini", model: "gemini-3.8-flash" },
      { provider: "openai", model: "gpt-6.1-sol" },
    ],
    assessment: [
      { provider: "anthropic", model: "claude-haiku-5-5" },
      { provider: "gemini", model: "gemini-3.8-flash" },
      { provider: "openai", model: "gpt-6.1-sol" },
    ],
    utility: [
      { provider: "anthropic", model: "claude-haiku-5-5" },
      { provider: "gemini", model: "gemini-3.8-flash" },
    ],
  },
  /** USD per 1M tokens — estimates for the cost dashboard. Update to your actual prices. */
  pricing: {
    "claude-haiku-5-5": { input: 0.1, output: 0.5 },
    "claude-sonnet-5-5": { input: 2, output: 10 },
    "claude-opus-5-5": { input: 4, output: 20 },
    "gemini-3.8-flash": { input: 0.75, output: 3.75 },
    "gpt-6.1-sol": { input: 2, output: 10 },
  },
  /** Cost estimates for voice and search. Set ttsPer1kChars to your ElevenLabs plan's effective rate. */
  voicePricing: { ttsPer1kChars: 0.15, sttPerHour: 0.4, searchPer1k: 10 },
  /** ElevenLabs TTS model per language. Flash v2.5 is cheapest and fastest; Malayalam needs Eleven v3. */
  ttsModels: { default: "eleven_flash_v2_5", ml: "eleven_v3" },
  sttModel: "scribe_v2",
  /** Voices offered to users (fill from Administration → Voices → "Load my ElevenLabs voices"). */
  voices: [],
  /** Per-user daily defaults (a user's own limit overrides these). */
  limits: {
    messagesPerDay: 150,
    voiceCharsPerDay: 15000,
    sttSecondsPerDay: 3600,
    coachSessionsPerDay: 4,
    monthlyBudgetUsd: 15,
    warnAtPercent: 80,
  },
  features: {
    liveSearch: true,        // uses the model's built-in web search, only for questions that need current information
    maxSearchesPerReply: 2,
    accessRequests: true,    // unknown Google accounts appear as "pending" for approval instead of being silently rejected
    maxSpokenReplyChars: 700,
  },
};

const cache = new Map();

export async function getConfig(env, key) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 15000) return hit.value;
  const row = await env.DB.prepare("SELECT value FROM config WHERE key = ?").bind(key).first();
  const saved = row ? parseJson(row.value, null) : null;
  const value = saved == null ? DEFAULTS[key] : mergeDefaults(DEFAULTS[key], saved);
  cache.set(key, { value, at: Date.now() });
  return value;
}

function mergeDefaults(def, saved) {
  if (def && typeof def === "object" && !Array.isArray(def) && saved && typeof saved === "object" && !Array.isArray(saved)) {
    return { ...def, ...saved };
  }
  return saved;
}

export async function setConfig(env, key, value, userId) {
  if (!(key in DEFAULTS)) throw new Error(`Unknown config key ${key}`);
  await env.DB.prepare(
    "INSERT INTO config (key, value, updated_by, updated_at) VALUES (?, ?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at",
  )
    .bind(key, JSON.stringify(value), userId)
    .run();
  cache.delete(key);
}

export async function allConfig(env) {
  const out = {};
  for (const key of Object.keys(DEFAULTS)) out[key] = await getConfig(env, key);
  return out;
}

export function providerConfigured(env, provider) {
  if (provider === "anthropic") return !!env.ANTHROPIC_API_KEY;
  if (provider === "gemini") return !!env.GEMINI_API_KEY;
  if (provider === "openai") return !!env.OPENAI_API_KEY;
  return false;
}

export function integrationStatus(env) {
  return {
    anthropic: !!env.ANTHROPIC_API_KEY,
    gemini: !!env.GEMINI_API_KEY,
    openai: !!env.OPENAI_API_KEY,
    elevenlabs: !!env.ELEVENLABS_API_KEY,
    googleSignIn: !!env.GOOGLE_CLIENT_ID,
  };
}
