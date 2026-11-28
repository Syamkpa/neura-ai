// Administrator features: users and access, usage & cost, configuration, voices, prompts, audit, health.
// Admin views never expose conversation or coaching content.
import { audit, revokeUserSessions, requireSuperAdmin } from "./auth.js";
import { allConfig, setConfig, DEFAULTS, integrationStatus } from "./config.js";
import { elevenLabsSubscription, listElevenLabsVoices } from "./voice.js";
import { DEFAULT_PROMPTS } from "./prompts.js";
import { monthCost } from "./usage.js";
import { uid, badRequest, notFound, forbidden, dayKey, addDays, pick, clientIp } from "./util.js";

const USER_COLS = "id, email, name, picture, role, status, companion_enabled, coach_enabled, limit_messages, limit_voice_chars, limit_stt_seconds, limit_coach_sessions, note, created_at, last_login_at";

export async function listUsers(env) {
  const day = dayKey(env);
  const { results } = await env.DB.prepare(
    `SELECT ${USER_COLS},
      (SELECT COALESCE(SUM(cost_usd),0) FROM usage WHERE usage.user_id = users.id AND day = ?) AS cost_today,
      (SELECT COALESCE(SUM(cost_usd),0) FROM usage WHERE usage.user_id = users.id AND substr(day,1,7) = substr(?,1,7)) AS cost_month,
      (SELECT COUNT(*) FROM usage WHERE usage.user_id = users.id AND day = ? AND kind = 'llm' AND ok = 1) AS messages_today
     FROM users ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at DESC`,
  )
    .bind(day, day, day)
    .all();
  return results;
}

export async function createUser(env, actor, request, body) {
  const b = pick(body, {
    email: ["string", { required: true, max: 200 }],
    name: ["string", { max: 100, default: "" }],
    role: ["string", { enum: ["user", "admin"], default: "user" }],
    companionEnabled: ["boolean", { default: true }],
    coachEnabled: ["boolean", { default: true }],
    note: ["string", { max: 300, default: "" }],
  });
  const email = b.email.toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw badRequest("Enter a valid email address.");
  if (b.role === "admin") requireSuperAdmin(actor);
  const existing = await env.DB.prepare("SELECT id, status FROM users WHERE email = ?").bind(email).first();
  if (existing) {
    if (existing.status === "pending") {
      await env.DB.prepare("UPDATE users SET status = 'active', role = ?, companion_enabled = ?, coach_enabled = ?, note = ?, created_by = ?, status_changed_at = datetime('now') WHERE id = ?")
        .bind(b.role, b.companionEnabled ? 1 : 0, b.coachEnabled ? 1 : 0, b.note, actor.id, existing.id)
        .run();
      await audit(env, "admin.user.approved", { actorId: actor.id, targetId: existing.id, ip: clientIp(request) });
      return { id: existing.id, approved: true };
    }
    throw badRequest("That email already has an account.");
  }
  const id = uid();
  await env.DB.prepare("INSERT INTO users (id, email, name, role, status, companion_enabled, coach_enabled, note, created_by) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)")
    .bind(id, email, b.name, b.role, b.companionEnabled ? 1 : 0, b.coachEnabled ? 1 : 0, b.note, actor.id)
    .run();
  await audit(env, "admin.user.created", { actorId: actor.id, targetId: id, ip: clientIp(request), details: { email, role: b.role } });
  return { id };
}

export async function updateUser(env, actor, request, id, body) {
  const target = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
  if (!target) throw notFound("User not found.");
  if (target.role === "super_admin" && actor.id !== target.id) throw forbidden("The Super Administrator account can't be changed by others.");
  if (target.id === actor.id && (body.status || body.role)) throw forbidden("You can't change your own role or status.");
  if (target.role === "admin" || body.role) requireSuperAdmin(actor);
  const sets = [];
  const vals = [];
  const add = (col, v) => {
    sets.push(`${col} = ?`);
    vals.push(v);
  };
  if (body.status !== undefined) {
    if (!["active", "suspended", "deactivated", "pending"].includes(body.status)) throw badRequest("Invalid status.");
    add("status", body.status);
    sets.push("status_changed_at = datetime('now')");
  }
  if (body.role !== undefined) {
    if (!["user", "admin"].includes(body.role)) throw badRequest("Invalid role.");
    add("role", body.role);
  }
  if (body.name !== undefined) add("name", String(body.name).slice(0, 100));
  if (body.note !== undefined) add("note", String(body.note).slice(0, 300));
  if (body.companionEnabled !== undefined) add("companion_enabled", body.companionEnabled ? 1 : 0);
  if (body.coachEnabled !== undefined) add("coach_enabled", body.coachEnabled ? 1 : 0);
  for (const [k, col] of [["limitMessages", "limit_messages"], ["limitVoiceChars", "limit_voice_chars"], ["limitSttSeconds", "limit_stt_seconds"], ["limitCoachSessions", "limit_coach_sessions"]]) {
    if (body[k] !== undefined) add(col, body[k] === null || body[k] === "" ? null : Math.max(0, Math.round(Number(body[k]))));
  }
  if (!sets.length) return { ok: true };
  vals.push(id);
  await env.DB.prepare(`UPDATE users SET ${sets.join(", ")} WHERE id = ?`).bind(...vals).run();
  if (body.status && body.status !== "active") await revokeUserSessions(env, id); // immediate loss of access
  await audit(env, body.status ? `admin.user.${body.status}` : "admin.user.updated", {
    actorId: actor.id,
    targetId: id,
    severity: body.status && body.status !== "active" ? "warning" : "info",
    ip: clientIp(request),
    details: { fields: Object.keys(body) },
  });
  return { ok: true };
}

export async function overview(env) {
  const day = dayKey(env);
  const counts = await env.DB.prepare("SELECT status, COUNT(*) AS n FROM users GROUP BY status").all();
  const active7 = await env.DB.prepare("SELECT COUNT(DISTINCT user_id) AS n FROM usage WHERE day >= ?").bind(addDays(day, -6)).first();
  const today = await env.DB.prepare(
    `SELECT context, kind, COUNT(*) AS requests, SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens,
            SUM(characters) AS characters, SUM(seconds) AS seconds, SUM(searches) AS searches, SUM(cost_usd) AS cost, SUM(CASE WHEN ok = 0 THEN 1 ELSE 0 END) AS failures
     FROM usage WHERE day = ? GROUP BY context, kind`,
  )
    .bind(day)
    .all();
  const errors = await env.DB.prepare("SELECT COUNT(*) AS n FROM errors WHERE created_at >= datetime('now', '-1 day')").first();
  const alerts = await env.DB.prepare("SELECT action, severity, created_at, details FROM audit WHERE severity != 'info' ORDER BY id DESC LIMIT 10").all();
  const cfg = await allConfig(env);
  return {
    users: Object.fromEntries(counts.results.map((r) => [r.status, r.n])),
    activeLast7Days: active7.n,
    today: today.results,
    monthCost: await monthCost(env),
    budget: cfg.limits.monthlyBudgetUsd,
    errors24h: errors.n,
    alerts: alerts.results,
    integrations: integrationStatus(env),
    elevenlabs: await elevenLabsSubscription(env),
  };
}

export async function usageReport(env, days = 30) {
  const since = addDays(dayKey(env), -Math.min(365, Math.max(1, days)) + 1);
  const byDay = await env.DB.prepare("SELECT day, kind, SUM(cost_usd) AS cost, COUNT(*) AS requests, SUM(characters) AS characters, SUM(input_tokens + output_tokens) AS tokens FROM usage WHERE day >= ? GROUP BY day, kind ORDER BY day").bind(since).all();
  const byModel = await env.DB.prepare("SELECT provider, model, kind, COUNT(*) AS requests, SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens, SUM(characters) AS characters, SUM(cost_usd) AS cost FROM usage WHERE day >= ? GROUP BY provider, model, kind ORDER BY cost DESC").bind(since).all();
  const byUser = await env.DB.prepare(
    "SELECT u.email, u.name, SUM(CASE WHEN g.context='companion' THEN g.cost_usd ELSE 0 END) AS companion_cost, SUM(CASE WHEN g.context='coach' THEN g.cost_usd ELSE 0 END) AS coach_cost, SUM(g.cost_usd) AS cost, SUM(g.characters) AS characters, SUM(CASE WHEN g.kind='llm' THEN 1 ELSE 0 END) AS messages FROM usage g LEFT JOIN users u ON u.id = g.user_id WHERE g.day >= ? GROUP BY g.user_id ORDER BY cost DESC LIMIT 100",
  )
    .bind(since)
    .all();
  return { since, byDay: byDay.results, byModel: byModel.results, byUser: byUser.results };
}

export async function getAdminConfig(env) {
  return { config: await allConfig(env), defaults: DEFAULTS, integrations: integrationStatus(env) };
}

export async function putAdminConfig(env, actor, request, key, value) {
  requireSuperAdmin(actor);
  if (!(key in DEFAULTS)) throw badRequest("Unknown setting.");
  if (key === "routing") {
    for (const [slot, list] of Object.entries(value ?? {})) {
      if (!Array.isArray(list) || !list.every((m) => ["anthropic", "gemini", "openai"].includes(m.provider) && typeof m.model === "string" && m.model.length < 80))
        throw badRequest(`Routing for ${slot} must be a list of {provider, model}.`);
    }
  }
  if (key === "voices" && (!Array.isArray(value) || !value.every((v) => v.voiceId && v.name))) throw badRequest("Voices must be a list of {voiceId, name, gender}.");
  await setConfig(env, key, value, actor.id);
  await audit(env, "admin.config.updated", { actorId: actor.id, ip: clientIp(request), details: { key } });
  return { ok: true };
}

export async function elevenVoices(env) {
  return { voices: await listElevenLabsVoices(env) };
}

export async function listPrompts(env) {
  const { results } = await env.DB.prepare("SELECT id, context, version, content, note, active, created_at FROM prompts ORDER BY context, version DESC").all();
  return { versions: results, defaults: DEFAULT_PROMPTS };
}

export async function createPrompt(env, actor, request, body) {
  requireSuperAdmin(actor);
  const b = pick(body, { context: ["string", { required: true, enum: ["companion", "coach"] }], content: ["string", { required: true, max: 30000 }], note: ["string", { max: 200, default: "" }], activate: ["boolean", { default: false }] });
  const last = await env.DB.prepare("SELECT MAX(version) AS v FROM prompts WHERE context = ?").bind(b.context).first();
  const version = (last?.v ?? 0) + 1;
  const stmts = [];
  if (b.activate) stmts.push(env.DB.prepare("UPDATE prompts SET active = 0 WHERE context = ?").bind(b.context));
  stmts.push(env.DB.prepare("INSERT INTO prompts (context, version, content, note, active, created_by) VALUES (?, ?, ?, ?, ?, ?)").bind(b.context, version, b.content, b.note, b.activate ? 1 : 0, actor.id));
  await env.DB.batch(stmts);
  await audit(env, "admin.prompt.created", { actorId: actor.id, ip: clientIp(request), details: { context: b.context, version, active: b.activate } });
  return { version };
}

export async function activatePrompt(env, actor, request, id) {
  requireSuperAdmin(actor);
  const p = await env.DB.prepare("SELECT context, version FROM prompts WHERE id = ?").bind(id).first();
  if (!p) throw notFound("Prompt version not found.");
  await env.DB.batch([env.DB.prepare("UPDATE prompts SET active = 0 WHERE context = ?").bind(p.context), env.DB.prepare("UPDATE prompts SET active = 1 WHERE id = ?").bind(id)]);
  await audit(env, "admin.prompt.activated", { actorId: actor.id, ip: clientIp(request), details: p });
  return { ok: true };
}

export async function useDefaultPrompt(env, actor, request, context) {
  requireSuperAdmin(actor);
  await env.DB.prepare("UPDATE prompts SET active = 0 WHERE context = ?").bind(context).run();
  await audit(env, "admin.prompt.default", { actorId: actor.id, ip: clientIp(request), details: { context } });
  return { ok: true };
}

export async function auditLog(env, limit = 200) {
  const { results } = await env.DB.prepare(
    "SELECT a.id, a.action, a.severity, a.ip, a.details, a.created_at, ua.email AS actor, ut.email AS target FROM audit a LEFT JOIN users ua ON ua.id = a.actor_id LEFT JOIN users ut ON ut.id = a.target_id ORDER BY a.id DESC LIMIT ?",
  )
    .bind(Math.min(500, limit))
    .all();
  return results;
}

export async function errorLog(env) {
  const { results } = await env.DB.prepare("SELECT id, source, message, created_at FROM errors ORDER BY id DESC LIMIT 200").all();
  return results;
}

export async function health(env) {
  const t = Date.now();
  let db = "ok";
  try {
    await env.DB.prepare("SELECT 1").first();
  } catch (e) {
    db = `error: ${e.message}`;
  }
  return { database: db, databaseLatencyMs: Date.now() - t, integrations: integrationStatus(env), environment: env.ENVIRONMENT ?? "unknown", time: new Date().toISOString() };
}
