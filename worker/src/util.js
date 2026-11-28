// Shared helpers for the Neura AI Worker.

export class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const unauthorized = (m = "Please sign in again.") => new HttpError(401, "unauthorized", m);
export const forbidden = (m = "You don't have access to this.") => new HttpError(403, "forbidden", m);
export const notFound = (m = "Not found.") => new HttpError(404, "not_found", m);
export const badRequest = (m) => new HttpError(400, "bad_request", m);
export const tooMany = (m, retryAfter = 60) => new HttpError(429, "rate_limited", m, { retryAfter });
export const limitReached = (m, extra = {}) => new HttpError(402, "usage_limit", m, extra);
export const unconfigured = (what) =>
  new HttpError(503, "unconfigured", `${what} is not configured yet. The administrator needs to add its API key (see SETUP.md).`, { integration: what });

export function uid() {
  return crypto.randomUUID();
}

export function randomToken(bytes = 32) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Local calendar day (YYYY-MM-DD) in the app's time zone offset (default UTC+3, Bahrain). */
export function dayKey(env, date = new Date()) {
  const offset = Number(env.TZ_OFFSET_MINUTES ?? 180);
  return new Date(date.getTime() + offset * 60000).toISOString().slice(0, 10);
}

export function monthKey(env, date = new Date()) {
  return dayKey(env, date).slice(0, 7);
}

export function addDays(day, n) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function parseJson(text, fallback) {
  if (text == null || text === "") return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

export function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

export function clip(text, max) {
  const s = String(text ?? "");
  return s.length > max ? s.slice(0, max) : s;
}

/** Validates a plain object against a tiny field spec — keeps the Worker dependency-free. */
export function pick(body, spec) {
  const out = {};
  for (const [key, rule] of Object.entries(spec)) {
    let v = body?.[key];
    const [type, opts = {}] = Array.isArray(rule) ? rule : [rule];
    if (v === undefined || v === null || v === "") {
      if (opts.required) throw badRequest(`${key} is required.`);
      if ("default" in opts) out[key] = opts.default;
      continue;
    }
    if (type === "string") {
      if (typeof v !== "string") throw badRequest(`${key} must be text.`);
      v = v.trim();
      if (opts.max && v.length > opts.max) throw badRequest(`${key} is too long (max ${opts.max} characters).`);
      if (opts.enum && !opts.enum.includes(v)) throw badRequest(`${key} is not a valid option.`);
    } else if (type === "number") {
      v = Number(v);
      if (!Number.isFinite(v)) throw badRequest(`${key} must be a number.`);
      if (opts.min != null && v < opts.min) throw badRequest(`${key} is too small.`);
      if (opts.max != null && v > opts.max) throw badRequest(`${key} is too large.`);
    } else if (type === "boolean") {
      v = v === true || v === "true" || v === 1;
    } else if (type === "array") {
      if (!Array.isArray(v)) throw badRequest(`${key} must be a list.`);
      if (opts.max && v.length > opts.max) throw badRequest(`${key} has too many items.`);
    } else if (type === "object") {
      if (typeof v !== "object") throw badRequest(`${key} must be an object.`);
    }
    out[key] = v;
  }
  return out;
}

export async function readBody(request, maxBytes = 256_000) {
  const len = Number(request.headers.get("content-length") ?? 0);
  if (len > maxBytes) throw badRequest("Request is too large.");
  const text = await request.text();
  if (text.length > maxBytes) throw badRequest("Request is too large.");
  return parseJson(text, {});
}

export function clientIp(request) {
  return request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0] ?? null;
}

/** Parses SQLite datetime('now') values ("YYYY-MM-DD HH:MM:SS", UTC) and ISO strings. */
export function sqlTime(s) {
  if (!s) return NaN;
  const t = String(s);
  return Date.parse(t.includes("T") ? t : t.replace(" ", "T") + "Z");
}
