// API client for the Neura AI Worker. The session token is a bearer token kept in this browser only.

const TOKEN_KEY = "neura.session";
export const API_BASE = String(window.NEURA_CONFIG?.apiBase ?? "").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error ?? `Request failed (${status})`);
    this.status = status;
    this.code = body?.code;
    this.body = body;
  }
}

export const session = {
  get token() {
    try {
      return localStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  },
  set(token) {
    localStorage.setItem(TOKEN_KEY, token);
  },
  clear() {
    localStorage.removeItem(TOKEN_KEY);
  },
};

let onUnauthorized = () => {};
export function setUnauthorizedHandler(fn) {
  onUnauthorized = fn;
}

function headers(extra = {}) {
  const h = { ...extra };
  if (session.token) h.authorization = `Bearer ${session.token}`;
  return h;
}

export async function api(path, { method = "GET", body, signal, raw = false } = {}) {
  let res;
  try {
    res = await fetch(API_BASE + path, {
      method,
      headers: headers(body !== undefined && !(body instanceof FormData) ? { "content-type": "application/json" } : {}),
      body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new ApiError(0, { error: "Can't reach Neura AI. Check your internet connection.", code: "network" });
  }
  if (raw && res.ok) return res;
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text.slice(0, 200) };
  }
  if (!res.ok) {
    if (res.status === 401 && path !== "/api/auth/google") onUnauthorized(data?.error);
    throw new ApiError(res.status, data);
  }
  return data;
}

/**
 * POSTs and reads a server-sent-event stream. Handlers: onMeta, onDelta(text), onSource, onDone, onError.
 * Returns when the stream ends. Abort with the signal (used for barge-in).
 */
export async function stream(path, body, handlers, signal) {
  let res;
  try {
    res = await fetch(API_BASE + path, { method: "POST", headers: headers({ "content-type": "application/json" }), body: JSON.stringify(body), signal });
  } catch (err) {
    if (err.name === "AbortError") return;
    throw new ApiError(0, { error: "Can't reach Neura AI. Check your internet connection.", code: "network" });
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) onUnauthorized(data?.error);
    throw new ApiError(res.status, data);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        let event = "message";
        let data = "";
        for (const line of block.split("\n")) {
          if (line.startsWith("event: ")) event = line.slice(7);
          else if (line.startsWith("data: ")) data += line.slice(6);
        }
        let payload = {};
        try {
          payload = data ? JSON.parse(data) : {};
        } catch {
          continue;
        }
        if (event === "meta") handlers.onMeta?.(payload);
        else if (event === "delta") handlers.onDelta?.(payload.text);
        else if (event === "source") handlers.onSource?.(payload);
        else if (event === "done") handlers.onDone?.(payload);
        else if (event === "cut") dispatchEvent(new CustomEvent("neura:cut"));
        else if (event === "error") throw new ApiError(payload.status ?? 500, payload);
      }
    }
  } catch (err) {
    if (err.name === "AbortError") return;
    throw err;
  }
}

export function clientId() {
  return crypto.randomUUID();
}
