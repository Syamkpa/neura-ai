// Neura AI — Cloudflare Worker entry point (API only; the web app is hosted on GitHub Pages).
import { authenticate, signIn, signOut, requireAdmin, requireFeature, rateLimit, audit, logError } from "./auth.js";
import { HttpError, readBody, notFound, badRequest, clientIp, parseJson } from "./util.js";
import { sseResponse } from "./sse.js";
import { getPrefs, updatePrefs } from "./prefs.js";
import { getConfig, integrationStatus } from "./config.js";
import { todayUsage } from "./usage.js";
import { textToSpeech, speechToText } from "./voice.js";
import { companionChat, listConversations, getConversation, deleteConversation, clearConversations } from "./companion.js";
import * as coach from "./coach.js";
import * as admin from "./admin.js";
import { listMemories, addMemory, updateMemory, deleteMemory, clearMemories } from "./memory.js";

function corsHeaders(env, request) {
  const origin = request.headers.get("origin");
  const allowed = String(env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const h = { vary: "Origin" };
  if (origin && allowed.includes(origin)) {
    h["access-control-allow-origin"] = origin;
    h["access-control-allow-headers"] = "authorization, content-type";
    h["access-control-allow-methods"] = "GET, POST, PUT, PATCH, DELETE, OPTIONS";
    h["access-control-max-age"] = "86400";
    h["access-control-expose-headers"] = "retry-after";
  }
  return h;
}

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
};

function json(data, cors, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...SECURITY_HEADERS, ...cors, "content-type": "application/json; charset=utf-8" } });
}

function errorJson(err, cors) {
  if (err instanceof HttpError) {
    const res = json({ error: err.message, code: err.code, ...err.extra }, cors, err.status);
    if (err.extra?.retryAfter) res.headers.set("retry-after", String(err.extra.retryAfter));
    return res;
  }
  console.error(err);
  return json({ error: "Something went wrong on the server. Please try again.", code: "internal" }, cors, 500);
}

/** Tiny path router: "/api/coach/sessions/:id/turn" → params.id */
function match(pattern, path) {
  const a = pattern.split("/");
  const b = path.split("/");
  if (a.length !== b.length) return null;
  const params = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(":")) params[a[i].slice(1)] = decodeURIComponent(b[i]);
    else if (a[i] !== b[i]) return null;
  }
  return params;
}

export default {
  async fetch(request, env, ctx) {
    const cors = corsHeaders(env, request);
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const method = request.method;
    if (method === "OPTIONS") return new Response(null, { status: cors["access-control-allow-origin"] ? 204 : 403, headers: cors });

    // Browsers from other sites can't use the API (CORS); non-browser calls still need a valid session token.
    const origin = request.headers.get("origin");
    if (origin && !cors["access-control-allow-origin"]) return json({ error: "Origin not allowed.", code: "forbidden" }, {}, 403);

    try {
      /* ── public ── */
      if (path === "/" || path === "/api") return json({ app: "Neura AI API", ok: true }, cors);
      if (path === "/api/public" && method === "GET") {
        const features = await getConfig(env, "features");
        return json({ appName: "Neura AI", googleClientId: env.GOOGLE_CLIENT_ID ?? null, accessRequests: !!features.accessRequests, environment: env.ENVIRONMENT ?? "production", devLogin: env.DEV_LOGIN === "true" && env.ENVIRONMENT !== "production" }, cors);
      }
      if (path === "/api/auth/google" && method === "POST") {
        const body = await readBody(request, 10_000);
        return json(await signIn(env, request, body.credential), cors);
      }
      if (path === "/api/auth/dev" && method === "POST") {
        // Local development only: lets you test without Google. Refused in production.
        if (env.DEV_LOGIN !== "true" || env.ENVIRONMENT === "production") throw notFound();
        const { devSignIn } = await import("./dev.js");
        return json(await devSignIn(env, request, await readBody(request, 2000)), cors);
      }

      /* ── authenticated ── */
      const { user, tokenHash } = await authenticate(env, request);
      const ip = clientIp(request);

      if (path === "/api/auth/logout" && method === "POST") {
        await signOut(env, tokenHash);
        await audit(env, "auth.signout", { actorId: user.id, ip });
        return json({ ok: true }, cors);
      }
      if (path === "/api/me" && method === "GET") {
        const [prefs, usage, limits, voices, features] = await Promise.all([getPrefs(env, user.id), todayUsage(env, user.id), getConfig(env, "limits"), getConfig(env, "voices"), getConfig(env, "features")]);
        return json({
          user,
          prefs,
          usage,
          limits: {
            messages: user.limits.messages ?? limits.messagesPerDay,
            voiceChars: user.limits.voiceChars ?? limits.voiceCharsPerDay,
            sttSeconds: user.limits.sttSeconds ?? limits.sttSecondsPerDay,
            coachSessions: user.limits.coachSessions ?? limits.coachSessionsPerDay,
          },
          voices: voices.map(({ voiceId, name, gender, accent, description }) => ({ voiceId, name, gender, accent, description })),
          integrations: integrationStatus(env),
          features: { liveSearch: features.liveSearch },
          providers: "Your messages are processed by the AI model provider configured by the administrator (Anthropic Claude by default) and, for voice, by ElevenLabs. Audio recordings are never stored.",
        }, cors);
      }
      if (path === "/api/me/prefs" && method === "PUT") return json(await updatePrefs(env, user.id, await readBody(request, 10_000)), cors);
      if (path === "/api/me/export" && method === "GET") return json(await exportData(env, user), { ...cors, "content-disposition": "attachment; filename=neura-ai-my-data.json" });
      if (path === "/api/me/data" && method === "DELETE") {
        const what = url.searchParams.get("type");
        if (what === "companion" || what === "all") await clearConversations(env, user.id);
        if (what === "coach" || what === "all") await env.DB.prepare("DELETE FROM coach_sessions WHERE user_id = ?").bind(user.id).run();
        if (what === "memories" || what === "all") {
          await clearMemories(env, user.id, "companion");
          await clearMemories(env, user.id, "coach");
        }
        if (what === "all") {
          await env.DB.batch([
            env.DB.prepare("DELETE FROM assessments WHERE user_id = ?").bind(user.id),
            env.DB.prepare("DELETE FROM lessons WHERE user_id = ?").bind(user.id),
            env.DB.prepare("DELETE FROM assignments WHERE user_id = ?").bind(user.id),
            env.DB.prepare("DELETE FROM achievements WHERE user_id = ?").bind(user.id),
            env.DB.prepare("DELETE FROM coach_profiles WHERE user_id = ?").bind(user.id),
          ]);
        }
        if (!["companion", "coach", "memories", "all"].includes(what)) throw badRequest("Choose what to delete.");
        await audit(env, "user.data.deleted", { actorId: user.id, ip, details: { type: what } });
        return json({ ok: true }, cors);
      }

      /* ── voice ── */
      if (path === "/api/voice/tts" && method === "POST") {
        await rateLimit(env, `tts:${user.id}`, 90, 60);
        const body = await readBody(request, 20_000);
        const context = body.context === "coach" ? "coach" : "companion";
        requireFeature(user, context);
        const res = await textToSpeech(env, user, { text: String(body.text ?? ""), lang: body.lang ?? null, context, prefs: await getPrefs(env, user.id) });
        for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
        return res;
      }
      if (path === "/api/voice/stt" && method === "POST") {
        await rateLimit(env, `stt:${user.id}`, 60, 60);
        const context = url.searchParams.get("context") === "coach" ? "coach" : "companion";
        requireFeature(user, context);
        return json(await speechToText(env, user, request, context), cors);
      }

      /* ── Neura Companion ── */
      if (path === "/api/companion/chat" && method === "POST") {
        requireFeature(user, "companion");
        await rateLimit(env, `chat:${user.id}`, 30, 60);
        const body = await readBody(request, 120_000);
        const { response, done } = sseResponse(cors, (send) => companionChat(env, ctx, user, body, send));
        ctx.waitUntil(done);
        return response;
      }
      if (path === "/api/companion/conversations" && method === "GET") return json(await listConversations(env, user.id), cors);
      if (path === "/api/companion/conversations" && method === "DELETE") {
        await clearConversations(env, user.id);
        return json({ ok: true }, cors);
      }
      let p;
      if ((p = match("/api/companion/conversations/:id", path))) {
        requireFeature(user, "companion");
        if (method === "GET") return json(await getConversation(env, user.id, p.id), cors);
        if (method === "DELETE") {
          await deleteConversation(env, user.id, p.id);
          return json({ ok: true }, cors);
        }
      }

      /* ── Communication Coach ── */
      if (path.startsWith("/api/coach")) requireFeature(user, "coach");
      if (path === "/api/coach/state" && method === "GET") return json(await coach.coachState(env, user), cors);
      if (path === "/api/coach/plan/refresh" && method === "POST") return json(await coach.refreshPlan(env, user), cors);
      if (path === "/api/coach/progress" && method === "GET") return json(await coach.progress(env, user, { from: url.searchParams.get("from"), to: url.searchParams.get("to") }), cors);
      if (path === "/api/coach/sessions" && method === "POST") return json(await coach.startSession(env, user, await readBody(request, 5000)), cors);
      if ((p = match("/api/coach/sessions/:id", path)) && method === "GET") return json(await coach.getSession(env, user, p.id), cors);
      if ((p = match("/api/coach/sessions/:id/turn", path)) && method === "POST") {
        await rateLimit(env, `coach:${user.id}`, 30, 60);
        const body = await readBody(request, 200_000);
        const { response, done } = sseResponse(cors, (send) => coach.coachTurn(env, ctx, user, p.id, body, send));
        ctx.waitUntil(done);
        return response;
      }
      if ((p = match("/api/coach/sessions/:id/advance", path)) && method === "POST") return json(await coach.advanceStage(env, ctx, user, p.id), cors);
      if ((p = match("/api/coach/sessions/:id/complete", path)) && method === "POST") return json(await coach.completeSession(env, ctx, user, p.id), cors);
      if ((p = match("/api/coach/sessions/:id/pause", path)) && method === "POST") {
        await coach.pauseSession(env, user, p.id);
        return json({ ok: true }, cors);
      }
      if ((p = match("/api/coach/sessions/:id/end", path)) && method === "POST") {
        await coach.endSession(env, user, p.id);
        return json({ ok: true }, cors);
      }
      if ((p = match("/api/coach/reports/:id", path)) && method === "GET") return json(await coach.getReport(env, user, p.id), cors);
      if ((p = match("/api/coach/assignments/:id", path)) && method === "POST") {
        const body = await readBody(request, 1000);
        await coach.markAssignment(env, user, p.id, !!body.done);
        return json({ ok: true }, cors);
      }

      /* ── memory (separate per experience) ── */
      if ((p = match("/api/memory/:context", path))) {
        if (!["companion", "coach"].includes(p.context)) throw notFound();
        requireFeature(user, p.context);
        if (method === "GET") return json(await listMemories(env, user.id, p.context), cors);
        if (method === "POST") {
          const body = await readBody(request, 5000);
          if (!String(body.content ?? "").trim()) throw badRequest("Write something to remember.");
          return json({ id: await addMemory(env, user.id, p.context, String(body.content), { category: "general", source: "user" }) }, cors);
        }
        if (method === "DELETE") {
          await clearMemories(env, user.id, p.context);
          return json({ ok: true }, cors);
        }
      }
      if ((p = match("/api/memory/:context/:id", path))) {
        if (method === "PUT") {
          const body = await readBody(request, 5000);
          await updateMemory(env, user.id, p.id, String(body.content ?? ""));
          return json({ ok: true }, cors);
        }
        if (method === "DELETE") {
          await deleteMemory(env, user.id, p.id);
          return json({ ok: true }, cors);
        }
      }

      /* ── administration ── */
      if (path.startsWith("/api/admin")) {
        requireAdmin(user);
        if (path === "/api/admin/overview") return json(await admin.overview(env), cors);
        if (path === "/api/admin/users" && method === "GET") return json(await admin.listUsers(env), cors);
        if (path === "/api/admin/users" && method === "POST") return json(await admin.createUser(env, user, request, await readBody(request, 5000)), cors);
        if ((p = match("/api/admin/users/:id", path)) && method === "PATCH") return json(await admin.updateUser(env, user, request, p.id, await readBody(request, 5000)), cors);
        if (path === "/api/admin/usage") return json(await admin.usageReport(env, Number(url.searchParams.get("days") ?? 30)), cors);
        if (path === "/api/admin/config" && method === "GET") return json(await admin.getAdminConfig(env), cors);
        if ((p = match("/api/admin/config/:key", path)) && method === "PUT") return json(await admin.putAdminConfig(env, user, request, p.key, (await readBody(request, 100_000)).value), cors);
        if (path === "/api/admin/voices/elevenlabs") return json(await admin.elevenVoices(env), cors);
        if (path === "/api/admin/prompts" && method === "GET") return json(await admin.listPrompts(env), cors);
        if (path === "/api/admin/prompts" && method === "POST") return json(await admin.createPrompt(env, user, request, await readBody(request, 60_000)), cors);
        if ((p = match("/api/admin/prompts/:id/activate", path)) && method === "POST") return json(await admin.activatePrompt(env, user, request, Number(p.id)), cors);
        if ((p = match("/api/admin/prompts/default/:context", path)) && method === "POST") return json(await admin.useDefaultPrompt(env, user, request, p.context), cors);
        if (path === "/api/admin/audit") return json(await admin.auditLog(env, Number(url.searchParams.get("limit") ?? 200)), cors);
        if (path === "/api/admin/errors") return json(await admin.errorLog(env), cors);
        if (path === "/api/admin/health") return json(await admin.health(env), cors);
      }
      throw notFound("No such endpoint.");
    } catch (err) {
      if (!(err instanceof HttpError)) await logError(env, `api ${method} ${path}`, err);
      return errorJson(err, cors);
    }
  },

  /** Daily housekeeping (cron): purge expired sessions and old rate-limit rows. */
  async scheduled(_event, env) {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM sessions WHERE expires_at < ? OR revoked = 1").bind(new Date(Date.now() - 86400_000).toISOString()),
      env.DB.prepare("DELETE FROM rate WHERE window_start < ?").bind(Math.floor(Date.now() / 1000) - 86400),
      env.DB.prepare("DELETE FROM errors WHERE created_at < datetime('now', '-60 days')"),
    ]);
  },
};

async function exportData(env, user) {
  const q = async (sql) => (await env.DB.prepare(sql).bind(user.id).all()).results;
  const prefs = await getPrefs(env, user.id);
  const conversations = await q("SELECT id, title, created_at, updated_at FROM conversations WHERE user_id = ?");
  const messages = await q("SELECT conversation_id, role, content, mode, created_at FROM messages WHERE user_id = ? ORDER BY created_at");
  return {
    exportedAt: new Date().toISOString(),
    account: { email: user.email, name: user.name, role: user.role },
    preferences: prefs,
    companion: { conversations: conversations.map((c) => ({ ...c, messages: messages.filter((m) => m.conversation_id === c.id) })), memories: await q("SELECT content, category, created_at FROM memories WHERE user_id = ? AND context = 'companion'") },
    coach: {
      profile: await q("SELECT level, goals, explanation_language, plan, streak, longest_streak, total_sessions, total_seconds FROM coach_profiles WHERE user_id = ?"),
      lessons: await q("SELECT title, kind, week, status, completed_at FROM lessons WHERE user_id = ?"),
      sessions: await q("SELECT id, title, kind, started_at, ended_at, active_seconds FROM coach_sessions WHERE user_id = ?"),
      assessments: (await q("SELECT kind, day, overall, skills, corrections FROM assessments WHERE user_id = ?")).map((a) => ({ ...a, skills: parseJson(a.skills, {}), corrections: parseJson(a.corrections, []) })),
      reports: (await q("SELECT session_id, report FROM reports WHERE user_id = ?")).map((r) => ({ sessionId: r.session_id, ...parseJson(r.report, {}) })),
      memories: await q("SELECT content, category, created_at FROM memories WHERE user_id = ? AND context = 'coach'"),
      achievements: await q("SELECT title, description, awarded_at FROM achievements WHERE user_id = ?"),
    },
  };
}
