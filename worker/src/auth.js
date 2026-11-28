// Google sign-in, allow-listed accounts, bearer sessions and role checks.
import { HttpError, forbidden, unauthorized, tooMany, randomToken, sha256Hex, uid, clientIp, sqlTime } from "./util.js";

const GOOGLE_ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);
const JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
let jwksCache = { keys: null, at: 0 };

function b64urlToBytes(s) {
  const pad = s.length % 4 ? "=".repeat(4 - (s.length % 4)) : "";
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function decodeJson(part) {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(part)));
}

async function googleKeys(fetchImpl = fetch) {
  if (jwksCache.keys && Date.now() - jwksCache.at < 6 * 3600_000) return jwksCache.keys;
  const res = await fetchImpl(JWKS_URL);
  if (!res.ok) throw new HttpError(503, "google_unavailable", "Couldn't reach Google to verify sign-in. Try again in a moment.");
  const { keys } = await res.json();
  jwksCache = { keys, at: Date.now() };
  return keys;
}

/**
 * Verifies a Google Identity Services ID token (RS256) entirely inside the Worker:
 * signature against Google's published keys, issuer, audience (our client ID), expiry and verified email.
 */
export async function verifyGoogleIdToken(token, clientId, { fetchImpl = fetch, now = Date.now() } = {}) {
  const parts = String(token ?? "").split(".");
  if (parts.length !== 3) throw unauthorized("Google sign-in failed. Please try again.");
  const header = decodeJson(parts[0]);
  const payload = decodeJson(parts[1]);
  if (header.alg !== "RS256") throw unauthorized("Unsupported sign-in token.");
  const keys = await googleKeys(fetchImpl);
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    jwksCache = { keys: null, at: 0 };
    throw unauthorized("Google sign-in key not recognised. Please try again.");
  }
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlToBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!ok) throw unauthorized("Google sign-in could not be verified.");
  if (!GOOGLE_ISSUERS.has(payload.iss)) throw unauthorized("Sign-in token has the wrong issuer.");
  if (payload.aud !== clientId) throw unauthorized("Sign-in token is not for this app.");
  if (typeof payload.exp !== "number" || payload.exp * 1000 < now - 60_000) throw unauthorized("Sign-in expired. Please sign in again.");
  if (!payload.email || payload.email_verified !== true) throw unauthorized("Your Google email address must be verified.");
  return { email: String(payload.email).toLowerCase(), name: payload.name ?? "", picture: payload.picture ?? null, sub: payload.sub };
}

export async function audit(env, action, { actorId = null, targetId = null, severity = "info", ip = null, details = {} } = {}) {
  try {
    await env.DB.prepare("INSERT INTO audit (actor_id, target_id, action, severity, ip, details) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(actorId, targetId, action, severity, ip, JSON.stringify(details))
      .run();
  } catch (err) {
    console.error("audit failed", err);
  }
}

export async function logError(env, source, err) {
  console.error(`[${source}]`, err);
  try {
    await env.DB.prepare("INSERT INTO errors (source, message) VALUES (?, ?)").bind(source, String(err?.message ?? err).slice(0, 1500)).run();
  } catch {
    /* ignore */
  }
}

/** Fixed-window rate limit kept in D1 so it applies across Worker instances. */
export async function rateLimit(env, key, limit, windowSeconds) {
  const nowSec = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare(
    `INSERT INTO rate (key, window_start, count) VALUES (?1, ?2, 1)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN rate.window_start <= ?2 - ?3 THEN 1 ELSE rate.count + 1 END,
       window_start = CASE WHEN rate.window_start <= ?2 - ?3 THEN ?2 ELSE rate.window_start END
     RETURNING count, window_start`,
  )
    .bind(key, nowSec, windowSeconds)
    .first();
  if (row.count > limit) throw tooMany("Too many requests. Please wait a moment and try again.", Math.max(1, row.window_start + windowSeconds - nowSec));
}

const SESSION_DAYS = 30;
const IDLE_DAYS = 7;

export async function signIn(env, request, credential) {
  const ip = clientIp(request);
  await rateLimit(env, `signin:${ip ?? "unknown"}`, 20, 600);
  if (!env.GOOGLE_CLIENT_ID) throw new HttpError(503, "unconfigured", "Google sign-in is not configured (GOOGLE_CLIENT_ID).");
  const g = await verifyGoogleIdToken(credential, env.GOOGLE_CLIENT_ID);
  const adminEmail = String(env.ADMIN_EMAIL ?? "").trim().toLowerCase();

  let user = await env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(g.email).first();
  if (!user && adminEmail && g.email === adminEmail) {
    // First sign-in of the Super Administrator (SK) bootstraps the account.
    const id = uid();
    await env.DB.prepare("INSERT INTO users (id, email, name, picture, role, status) VALUES (?, ?, ?, ?, 'super_admin', 'active')")
      .bind(id, g.email, g.name, g.picture)
      .run();
    await audit(env, "setup.super_admin_created", { actorId: id, severity: "critical", ip });
    user = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
  }
  if (!user) {
    const { getConfig } = await import("./config.js");
    const features = await getConfig(env, "features");
    if (features.accessRequests) {
      await env.DB.prepare("INSERT OR IGNORE INTO users (id, email, name, picture, role, status) VALUES (?, ?, ?, ?, 'user', 'pending')")
        .bind(uid(), g.email, g.name, g.picture)
        .run();
    }
    await audit(env, "auth.signin.not_authorized", { severity: "warning", ip, details: { email: g.email } });
    throw new HttpError(403, "not_authorized", features.accessRequests
      ? "Your access request has been sent. You'll be able to sign in once the administrator approves it."
      : "This Google account isn't authorised for Neura AI. Ask the administrator for access.");
  }
  if (user.status === "pending") throw new HttpError(403, "pending", "Your access request is waiting for administrator approval.");
  if (user.status !== "active") {
    await audit(env, "auth.signin.blocked", { targetId: user.id, severity: "warning", ip, details: { status: user.status } });
    throw new HttpError(403, "account_inactive", "This account is not active. Please contact the administrator.");
  }
  await env.DB.prepare("UPDATE users SET name = CASE WHEN name = '' THEN ? ELSE name END, picture = ? WHERE id = ?").bind(g.name, g.picture, user.id).run();
  const token = randomToken(32);
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?)").bind(
      await sha256Hex(token),
      user.id,
      expires,
      ip,
      (request.headers.get("user-agent") ?? "").slice(0, 200),
    ),
    env.DB.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?").bind(user.id),
    env.DB.prepare("INSERT OR IGNORE INTO preferences (user_id) VALUES (?)").bind(user.id),
    env.DB.prepare("INSERT OR IGNORE INTO coach_profiles (user_id) VALUES (?)").bind(user.id),
  ]);
  await audit(env, "auth.signin.success", { actorId: user.id, ip });
  return { token, expiresAt: expires };
}

/**
 * Resolves the bearer token on every request. Suspended or deactivated users lose access immediately,
 * because status is checked here rather than cached in the token.
 */
export async function authenticate(env, request) {
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : null;
  if (!token || token.length < 20 || token.length > 100) throw unauthorized();
  const hash = await sha256Hex(token);
  const row = await env.DB.prepare(
    `SELECT s.token_hash, s.expires_at, s.last_seen_at, s.revoked, u.*
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
  )
    .bind(hash)
    .first();
  if (!row || row.revoked) throw unauthorized();
  const now = Date.now();
  if (Date.parse(row.expires_at) < now) throw unauthorized("Your session expired. Please sign in again.");
  if (sqlTime(row.last_seen_at) + IDLE_DAYS * 86400_000 < now) throw unauthorized("You were signed out after a period of inactivity.");
  if (row.status !== "active") throw unauthorized("This account is no longer active.");
  if (now - sqlTime(row.last_seen_at) > 5 * 60_000) {
    await env.DB.prepare("UPDATE sessions SET last_seen_at = datetime('now') WHERE token_hash = ?").bind(hash).run();
  }
  return {
    tokenHash: hash,
    user: {
      id: row.id,
      email: row.email,
      name: row.name,
      picture: row.picture,
      role: row.role,
      status: row.status,
      companionEnabled: !!row.companion_enabled,
      coachEnabled: !!row.coach_enabled,
      limits: {
        messages: row.limit_messages,
        voiceChars: row.limit_voice_chars,
        sttSeconds: row.limit_stt_seconds,
        coachSessions: row.limit_coach_sessions,
      },
    },
  };
}

export async function signOut(env, tokenHash) {
  await env.DB.prepare("UPDATE sessions SET revoked = 1 WHERE token_hash = ?").bind(tokenHash).run();
}

export async function revokeUserSessions(env, userId) {
  await env.DB.prepare("UPDATE sessions SET revoked = 1 WHERE user_id = ?").bind(userId).run();
}

export const isAdmin = (user) => user.role === "super_admin" || user.role === "admin";

export function requireAdmin(user) {
  if (!isAdmin(user)) throw forbidden("Administrator access is required.");
}

export function requireSuperAdmin(user) {
  if (user.role !== "super_admin") throw forbidden("Only the Super Administrator can do this.");
}

export function requireFeature(user, feature) {
  if (feature === "companion" && !user.companionEnabled) throw forbidden("Neura Companion is not enabled for your account.");
  if (feature === "coach" && !user.coachEnabled) throw forbidden("The Communication Coach is not enabled for your account.");
}
