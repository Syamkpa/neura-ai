// ElevenLabs text-to-speech and speech-to-text, proxied so the API key never reaches the browser.
import { getConfig } from "./config.js";
import { enforceLimits, recordUsage } from "./usage.js";
import { HttpError, badRequest, unconfigured, clip } from "./util.js";

const BASE = "https://api.elevenlabs.io";
const FLASH_LANGS = new Set(["en", "hi", "ta", "ar"]);

export async function ttsModelFor(env, lang) {
  const map = await getConfig(env, "ttsModels");
  return map[(lang ?? "").slice(0, 2)] ?? map.default ?? "eleven_flash_v2_5";
}

/** Removes markup that shouldn't be spoken and caps length (cost control). */
export function speakable(text, max = 700) {
  const cleaned = String(text)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[(\d+)\]/g, "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[*_#>`|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return clip(cleaned, max);
}

export async function resolveVoiceId(env, prefs, context) {
  const voices = await getConfig(env, "voices");
  const chosen = context === "coach" ? prefs.coachVoice : prefs.companionVoice;
  if (chosen && (voices.length === 0 || voices.some((v) => v.voiceId === chosen))) return chosen;
  if (voices.length) {
    const wantGender = (context === "coach" ? prefs.coachVoiceGender : prefs.companionVoiceGender) ?? "female";
    return (voices.find((v) => v.gender === wantGender) ?? voices[0]).voiceId;
  }
  return env.ELEVENLABS_VOICE_FEMALE || env.ELEVENLABS_VOICE_MALE || null;
}

export async function textToSpeech(env, user, { text, lang, context, prefs }) {
  if (!env.ELEVENLABS_API_KEY) throw unconfigured("ElevenLabs voice");
  const features = await getConfig(env, "features");
  const input = speakable(text, features.maxSpokenReplyChars);
  if (!input) throw badRequest("Nothing to speak.");
  await enforceLimits(env, user, "tts", input.length);
  const voiceId = await resolveVoiceId(env, prefs, context);
  if (!voiceId) throw new HttpError(503, "unconfigured", "No voice is selected. The administrator needs to add voices in Administration → Voices.");
  const model = await ttsModelFor(env, lang);
  const speed = Number(context === "coach" ? prefs.coachSpeed : prefs.companionSpeed) || 1;
  const settings = { stability: 0.5, similarity_boost: 0.8 };
  if (model.startsWith("eleven_flash") || model.startsWith("eleven_multilingual")) settings.speed = Math.min(1.2, Math.max(0.7, speed));
  const body = { text: input, model_id: model, voice_settings: settings };
  const l2 = (lang ?? "").slice(0, 2);
  if (model.startsWith("eleven_flash_v2_5") && FLASH_LANGS.has(l2)) body.language_code = l2;
  const started = Date.now();
  const res = await fetch(`${BASE}/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream?output_format=mp3_44100_64`, {
    method: "POST",
    headers: { "xi-api-key": env.ELEVENLABS_API_KEY, "content-type": "application/json", accept: "audio/mpeg" },
    body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => "");
    await recordUsage(env, { userId: user.id, context, kind: "tts", provider: "elevenlabs", model, ok: false, latencyMs: Date.now() - started });
    throw new HttpError(502, "tts_failed", `Voice generation failed (ElevenLabs ${res.status}). ${detail.slice(0, 160)}`);
  }
  await recordUsage(env, { userId: user.id, context, kind: "tts", provider: "elevenlabs", model, characters: input.length, latencyMs: Date.now() - started });
  return new Response(res.body, { headers: { "content-type": "audio/mpeg", "cache-control": "no-store" } });
}

const ISO3 = { eng: "en", mal: "ml", hin: "hi", tam: "ta", ara: "ar" };
export const normLang = (c) => (c ? ISO3[c.toLowerCase()] ?? c.toLowerCase().slice(0, 2) : null);

/**
 * Speech-to-text with ElevenLabs Scribe. Returns text, detected language and word timings —
 * the timings power the coach's pace, pause and filler measurements. Audio is never stored.
 */
export async function speechToText(env, user, request, context) {
  if (!env.ELEVENLABS_API_KEY) throw unconfigured("ElevenLabs speech recognition");
  await enforceLimits(env, user, "stt");
  const form = await request.formData();
  const audio = form.get("audio");
  const durationMs = Number(form.get("durationMs") ?? 0);
  const language = String(form.get("language") ?? "auto");
  if (!audio || typeof audio === "string") throw badRequest("No audio received.");
  if (audio.size > 8_000_000) throw badRequest("Recording is too long. Please keep each turn under about 90 seconds.");
  const model = await getConfig(env, "sttModel");
  const out = new FormData();
  out.append("model_id", model);
  out.append("file", audio, "speech.wav");
  out.append("tag_audio_events", "false");
  out.append("timestamps_granularity", "word");
  if (language && language !== "auto") out.append("language_code", language);
  const started = Date.now();
  const res = await fetch(`${BASE}/v1/speech-to-text`, { method: "POST", headers: { "xi-api-key": env.ELEVENLABS_API_KEY }, body: out });
  const seconds = durationMs > 0 ? durationMs / 1000 : audio.size / 32000;
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    await recordUsage(env, { userId: user.id, context, kind: "stt", provider: "elevenlabs", model, ok: false, latencyMs: Date.now() - started });
    throw new HttpError(502, "stt_failed", `Speech recognition failed (ElevenLabs ${res.status}). ${detail.slice(0, 160)}`);
  }
  const json = await res.json();
  await recordUsage(env, { userId: user.id, context, kind: "stt", provider: "elevenlabs", model, seconds, latencyMs: Date.now() - started });
  const words = (json.words ?? [])
    .filter((w) => w.type === "word")
    .map((w) => ({ text: w.text, start: w.start, end: w.end, logprob: w.logprob }));
  return { text: String(json.text ?? "").trim(), language: normLang(json.language_code), languageProbability: json.language_probability ?? null, words, durationMs };
}

export async function listElevenLabsVoices(env) {
  if (!env.ELEVENLABS_API_KEY) throw unconfigured("ElevenLabs");
  const res = await fetch(`${BASE}/v1/voices`, { headers: { "xi-api-key": env.ELEVENLABS_API_KEY } });
  if (!res.ok) throw new HttpError(502, "elevenlabs", `ElevenLabs voices request failed (${res.status}).`);
  const json = await res.json();
  return (json.voices ?? []).map((v) => ({
    voiceId: v.voice_id,
    name: v.name,
    gender: ["male", "female"].includes((v.labels?.gender ?? "").toLowerCase()) ? v.labels.gender.toLowerCase() : "neutral",
    accent: v.labels?.accent ?? "",
    description: v.labels?.description ?? v.description ?? "",
    category: v.category ?? "",
    previewUrl: v.preview_url ?? null,
  }));
}

export async function elevenLabsSubscription(env) {
  if (!env.ELEVENLABS_API_KEY) return null;
  try {
    const res = await fetch(`${BASE}/v1/user/subscription`, { headers: { "xi-api-key": env.ELEVENLABS_API_KEY } });
    if (!res.ok) return null;
    const j = await res.json();
    return {
      tier: j.tier,
      used: j.character_count,
      limit: j.character_limit,
      resetsAt: j.next_character_count_reset_unix ? new Date(j.next_character_count_reset_unix * 1000).toISOString() : null,
    };
  } catch {
    return null;
  }
}
