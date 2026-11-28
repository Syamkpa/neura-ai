import { parseJson, badRequest } from "./util.js";

export const PREF_DEFAULTS = {
  theme: "system", // system | dark | light
  language: "auto", // auto | en | ml | hi | ta | ar
  knowledgeLevel: "adaptive", // adaptive | simple | standard | expert
  ageGroup: "adult", // teen | adult — teens get age-appropriate safeguards
  companionVoice: null,
  companionVoiceGender: "female",
  companionSpeed: 1,
  coachVoice: null,
  coachVoiceGender: "female",
  coachSpeed: 0.9,
  voiceReplies: true,
  autoListen: true,
  bargeIn: true,
  companionMemory: false, // off until the user turns it on (explicit consent)
  coachMemory: true,
  saveHistory: true, // false = private mode, Companion conversations aren't stored
  liveSearch: true,
  correctionMode: "end", // immediate | end
  sessionMinutes: 15,
  explanationLanguage: "en",
  realtimeAssessment: false,
};

const RULES = {
  theme: ["system", "dark", "light"],
  language: ["auto", "en", "ml", "hi", "ta", "ar"],
  knowledgeLevel: ["adaptive", "simple", "standard", "expert"],
  ageGroup: ["teen", "adult"],
  companionVoiceGender: ["female", "male"],
  coachVoiceGender: ["female", "male"],
  correctionMode: ["immediate", "end"],
  explanationLanguage: ["en", "ml", "hi", "ta", "ar"],
};

export async function getPrefs(env, userId) {
  const row = await env.DB.prepare("SELECT data FROM preferences WHERE user_id = ?").bind(userId).first();
  return { ...PREF_DEFAULTS, ...parseJson(row?.data, {}) };
}

export async function updatePrefs(env, userId, patch) {
  const current = await getPrefs(env, userId);
  const next = { ...current };
  for (const [k, v] of Object.entries(patch ?? {})) {
    if (!(k in PREF_DEFAULTS)) continue;
    if (RULES[k] && !RULES[k].includes(v)) throw badRequest(`Invalid value for ${k}.`);
    if (typeof PREF_DEFAULTS[k] === "boolean") next[k] = !!v;
    else if (k === "sessionMinutes") next[k] = [10, 15, 20, 30].includes(Number(v)) ? Number(v) : 15;
    else if (k.endsWith("Speed")) next[k] = Math.min(1.2, Math.max(0.7, Number(v) || 1));
    else if (k.endsWith("Voice")) next[k] = v ? String(v).slice(0, 64) : null;
    else next[k] = v;
  }
  await env.DB.prepare("INSERT INTO preferences (user_id, data, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at")
    .bind(userId, JSON.stringify(next))
    .run();
  for (const k of ["companionMemory", "coachMemory", "saveHistory"]) {
    if (k in (patch ?? {}) && current[k] !== next[k]) {
      await env.DB.prepare("INSERT INTO consents (user_id, type, granted) VALUES (?, ?, ?)").bind(userId, k, next[k] ? 1 : 0).run();
    }
  }
  return next;
}
