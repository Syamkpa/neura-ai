// Usage metering, cost estimates and server-side limit enforcement.
import { getConfig } from "./config.js";
import { dayKey, monthKey, limitReached } from "./util.js";

export async function recordUsage(env, u) {
  const pricing = await getConfig(env, "pricing");
  const vp = await getConfig(env, "voicePricing");
  let cost = 0;
  if (u.kind === "llm") {
    const p = pricing[u.model] ?? { input: 0, output: 0 };
    cost = ((u.inputTokens ?? 0) * p.input + (u.outputTokens ?? 0) * p.output) / 1e6 + ((u.searches ?? 0) * vp.searchPer1k) / 1000;
  } else if (u.kind === "tts") cost = ((u.characters ?? 0) / 1000) * vp.ttsPer1kChars;
  else if (u.kind === "stt") cost = ((u.seconds ?? 0) / 3600) * vp.sttPerHour;
  await env.DB.prepare(
    `INSERT INTO usage (user_id, context, kind, provider, model, input_tokens, output_tokens, characters, seconds, searches, cost_usd, ok, latency_ms, day)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      u.userId ?? null,
      u.context ?? "system",
      u.kind,
      u.provider,
      u.model ?? "",
      u.inputTokens ?? 0,
      u.outputTokens ?? 0,
      u.characters ?? 0,
      u.seconds ?? 0,
      u.searches ?? 0,
      cost,
      u.ok === false ? 0 : 1,
      u.latencyMs ?? null,
      dayKey(env),
    )
    .run();
  return cost;
}

export async function todayUsage(env, userId) {
  const day = dayKey(env);
  const row = await env.DB.prepare(
    `SELECT
       COALESCE(SUM(CASE WHEN kind = 'llm' AND ok = 1 THEN 1 ELSE 0 END), 0) AS messages,
       COALESCE(SUM(CASE WHEN kind = 'tts' THEN characters ELSE 0 END), 0) AS voice_chars,
       COALESCE(SUM(CASE WHEN kind = 'stt' THEN seconds ELSE 0 END), 0) AS stt_seconds,
       COALESCE(SUM(cost_usd), 0) AS cost
     FROM usage WHERE user_id = ? AND day = ?`,
  )
    .bind(userId, day)
    .first();
  const sessions = await env.DB.prepare("SELECT COUNT(*) AS n FROM coach_sessions WHERE user_id = ? AND substr(started_at, 1, 10) >= ?")
    .bind(userId, day)
    .first();
  return { messages: row.messages, voiceChars: row.voice_chars, sttSeconds: row.stt_seconds, cost: row.cost, coachSessions: sessions.n };
}

export async function monthCost(env) {
  const row = await env.DB.prepare("SELECT COALESCE(SUM(cost_usd), 0) AS c FROM usage WHERE substr(day, 1, 7) = ?").bind(monthKey(env)).first();
  return row.c;
}

/**
 * Throws a 402 before any paid API call if a daily per-user limit or the monthly application budget is reached.
 * kind: "llm" | "tts" | "stt" | "coach_session". Returns warnings when usage passes the warning threshold.
 */
export async function enforceLimits(env, user, kind, amount = 0) {
  const d = await getConfig(env, "limits");
  const used = await todayUsage(env, user.id);
  const lim = {
    messages: user.limits?.messages ?? d.messagesPerDay,
    voiceChars: user.limits?.voiceChars ?? d.voiceCharsPerDay,
    sttSeconds: user.limits?.sttSeconds ?? d.sttSecondsPerDay,
    coachSessions: user.limits?.coachSessions ?? d.coachSessionsPerDay,
  };
  const checks = {
    llm: [["Today's AI messages", used.messages, lim.messages]],
    tts: [["Today's voice replies", used.voiceChars + amount, lim.voiceChars]],
    stt: [["Today's listening time", used.sttSeconds, lim.sttSeconds]],
    coach_session: [["Today's coaching sessions", used.coachSessions, lim.coachSessions]],
  }[kind] ?? [];
  const warnings = [];
  for (const [label, value, limit] of checks) {
    if (limit == null || limit < 0) continue;
    if (value >= limit) throw limitReached(`${label} limit is reached. It resets tomorrow, or the administrator can raise it.`, { limit: label, kind });
    if (value >= (limit * d.warnAtPercent) / 100) warnings.push(`${label}: ${Math.round((value / limit) * 100)}% used`);
  }
  if (d.monthlyBudgetUsd != null && d.monthlyBudgetUsd > 0) {
    const spent = await monthCost(env);
    if (spent >= d.monthlyBudgetUsd) throw limitReached("This month's application budget has been reached. The administrator can raise it in Administration → Limits.", { kind: "budget" });
    if (spent >= (d.monthlyBudgetUsd * d.warnAtPercent) / 100 && user.role !== "user") warnings.push(`Monthly budget: ${Math.round((spent / d.monthlyBudgetUsd) * 100)}% used`);
  }
  return warnings;
}
