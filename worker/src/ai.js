// Model providers (Anthropic Claude, Google Gemini, OpenAI) behind one streaming interface,
// with administrator-controlled routing, automatic fallback and cost metering.
import { getConfig, providerConfigured } from "./config.js";
import { recordUsage } from "./usage.js";
import { logError } from "./auth.js";
import { HttpError, unconfigured } from "./util.js";

export class ProviderError extends Error {
  constructor(provider, status, message) {
    super(message);
    this.provider = provider;
    this.status = status;
  }
}

/** Minimal SSE reader. */
export async function* readSse(body) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let i;
    while ((i = buf.search(/\r?\n\r?\n/)) >= 0) {
      const raw = buf.slice(0, i);
      buf = buf.slice(i).replace(/^\r?\n\r?\n/, "");
      const data = raw
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).replace(/^ /, ""))
        .join("\n");
      if (data) yield data;
    }
  }
  const tail = buf
    .split(/\r?\n/)
    .filter((l) => l.startsWith("data:"))
    .map((l) => l.slice(5).trim())
    .join("\n");
  if (tail) yield tail;
}

async function fail(provider, res) {
  let detail = "";
  try {
    const t = await res.text();
    const j = JSON.parse(t);
    detail = j?.error?.message ?? j?.message ?? t.slice(0, 200);
  } catch {
    /* ignore */
  }
  throw new ProviderError(provider, res.status, `${provider} ${res.status}${detail ? `: ${detail}` : ""}`);
}

/* Each provider yields {type:"text"} | {type:"source"} | {type:"done", usage}. */

async function* anthropicStream(env, model, req) {
  const body = { model, max_tokens: req.maxTokens, system: req.system, messages: req.messages, stream: true };
  // Claude 5.x: no temperature/prefill; thinking depth via output_config.effort. "low" keeps voice replies fast and cheap.
  body.output_config = { effort: req.effort ?? "low" };
  if (req.search) body.tools = [{ type: "web_search_20250305", name: "web_search", max_uses: req.search.maxUses ?? 2, allowed_callers: ["direct"] }];
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
    body: JSON.stringify(body),
    signal: req.signal,
  });
  if (!res.ok || !res.body) await fail("anthropic", res);
  let input = 0;
  let output = 0;
  let searches = 0;
  for await (const data of readSse(res.body)) {
    let e;
    try {
      e = JSON.parse(data);
    } catch {
      continue;
    }
    if (e.type === "message_start") input = (e.message?.usage?.input_tokens ?? 0) + (e.message?.usage?.cache_read_input_tokens ?? 0);
    else if (e.type === "content_block_start" && e.content_block?.type === "server_tool_use") searches++;
    else if (e.type === "content_block_start" && e.content_block?.type === "web_search_tool_result") {
      const results = Array.isArray(e.content_block.content) ? e.content_block.content : [];
      for (const r of results) if (r.url) yield { type: "source", source: { title: r.title ?? r.url, url: r.url, date: r.page_age ?? null } };
    } else if (e.type === "content_block_delta" && e.delta?.type === "text_delta" && e.delta.text) yield { type: "text", text: e.delta.text };
    else if (e.type === "message_delta" && e.usage?.output_tokens) output = e.usage.output_tokens;
    else if (e.type === "error") throw new ProviderError("anthropic", 500, e.error?.message ?? "stream error");
  }
  yield { type: "done", usage: { inputTokens: input, outputTokens: output, searches } };
}

async function* geminiStream(env, model, req) {
  const body = {
    systemInstruction: { parts: [{ text: req.system }] },
    contents: req.messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
    generationConfig: { maxOutputTokens: req.maxTokens, ...(req.json ? { responseMimeType: "application/json" } : {}) },
  };
  if (req.search) body.tools = [{ google_search: {} }];
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
    body: JSON.stringify(body),
    signal: req.signal,
  });
  if (!res.ok || !res.body) await fail("gemini", res);
  let input = 0;
  let output = 0;
  let searches = 0;
  for await (const data of readSse(res.body)) {
    let c;
    try {
      c = JSON.parse(data);
    } catch {
      continue;
    }
    const cand = c.candidates?.[0];
    for (const p of cand?.content?.parts ?? []) if (p.text && !p.thought) yield { type: "text", text: p.text };
    const chunks = cand?.groundingMetadata?.groundingChunks ?? [];
    if (chunks.length) searches = 1;
    for (const g of chunks) if (g.web?.uri) yield { type: "source", source: { title: g.web.title ?? g.web.uri, url: g.web.uri, date: null } };
    if (c.usageMetadata) {
      input = c.usageMetadata.promptTokenCount ?? input;
      output = (c.usageMetadata.candidatesTokenCount ?? 0) + (c.usageMetadata.thoughtsTokenCount ?? 0);
    }
  }
  yield { type: "done", usage: { inputTokens: input, outputTokens: output, searches } };
}

async function* openaiStream(env, model, req) {
  const body = {
    model,
    messages: [{ role: "system", content: req.system }, ...req.messages],
    max_completion_tokens: req.maxTokens,
    reasoning_effort: req.effort ?? "low",
    stream: true,
    stream_options: { include_usage: true },
    ...(req.json ? { response_format: { type: "json_object" } } : {}),
  };
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.OPENAI_API_KEY}` },
    body: JSON.stringify(body),
    signal: req.signal,
  });
  if (!res.ok || !res.body) await fail("openai", res);
  let input = 0;
  let output = 0;
  for await (const data of readSse(res.body)) {
    if (data === "[DONE]") break;
    let c;
    try {
      c = JSON.parse(data);
    } catch {
      continue;
    }
    const t = c.choices?.[0]?.delta?.content;
    if (t) yield { type: "text", text: t };
    if (c.usage) {
      input = c.usage.prompt_tokens ?? input;
      output = c.usage.completion_tokens ?? output;
    }
  }
  yield { type: "done", usage: { inputTokens: input, outputTokens: output, searches: 0 } };
}

const STREAMS = { anthropic: anthropicStream, gemini: geminiStream, openai: openaiStream };

/** Optional offline mock for local development only (MOCK_AI="true" and ENVIRONMENT !== "production"). */
async function* mockStream(_env, _model, req, label) {
  const last = req.messages[req.messages.length - 1]?.content ?? "";
  const { mockJsonFor } = await import("./dev.js");
  const text = req.json
    ? mockJsonFor(label)
    : `[Development mock reply — no AI provider was called.] You said: "${last.slice(0, 160)}". In production this answer comes from the configured model.${/coach/.test(label ?? "") ? " [[EXERCISE]]" : ""}`;
  for (const piece of text.match(/.{1,24}/gs) ?? []) yield { type: "text", text: piece };
  yield { type: "done", usage: { inputTokens: 0, outputTokens: 0, searches: 0 } };
}

export function mockEnabled(env) {
  return env.MOCK_AI === "true" && env.ENVIRONMENT !== "production";
}

/**
 * Streams a completion for a routing slot ("companion" | "companionDeep" | "coach" | "assessment" | "utility").
 * Falls back to the next configured model if a provider fails before producing any text.
 */
export async function* routeStream(env, { slot, userId, context, request, label }) {
  if (mockEnabled(env)) {
    yield { type: "meta", provider: "mock", model: "mock" };
    yield* mockStream(env, "mock", request, label ?? slot);
    return;
  }
  const routing = await getConfig(env, "routing");
  const candidates = (routing[slot] ?? routing.companion).filter((c) => providerConfigured(env, c.provider));
  if (!candidates.length) throw unconfigured("An AI provider (Anthropic Claude, Google Gemini or OpenAI)");
  let lastErr = null;
  for (const c of candidates) {
    const started = Date.now();
    let emitted = false;
    try {
      for await (const evt of STREAMS[c.provider](env, c.model, request)) {
        if (evt.type === "done") {
          await recordUsage(env, { userId, context, kind: "llm", provider: c.provider, model: c.model, ...evt.usage, latencyMs: Date.now() - started });
        } else {
          if (!emitted) {
            emitted = true;
            yield { type: "meta", provider: c.provider, model: c.model };
          }
          yield evt;
        }
      }
      if (!emitted) yield { type: "meta", provider: c.provider, model: c.model };
      return;
    } catch (err) {
      if (request.signal?.aborted) return;
      lastErr = err;
      await recordUsage(env, { userId, context, kind: "llm", provider: c.provider, model: c.model, ok: false, latencyMs: Date.now() - started }).catch(() => {});
      await logError(env, `ai.${c.provider}.${label ?? slot}`, err);
      if (emitted) throw err;
    }
  }
  throw new HttpError(502, "ai_unavailable", `The AI service is unavailable right now (${lastErr?.message ?? "unknown error"}). Please try again.`);
}

export async function routeText(env, opts) {
  let text = "";
  let model = "";
  for await (const e of routeStream(env, opts)) {
    if (e.type === "meta") model = e.model;
    else if (e.type === "text") text += e.text;
  }
  return { text, model };
}

export function extractJson(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const s = fenced ? fenced[1] : text;
  const a = s.indexOf("{");
  const b = s.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("No JSON object in model output");
  return JSON.parse(s.slice(a, b + 1));
}

/** Structured JSON output with one repair attempt. `validate` throws on invalid shape and returns the cleaned value. */
export async function routeJson(env, opts, validate) {
  const first = await routeText(env, { ...opts, request: { ...opts.request, json: true } });
  try {
    return { data: validate(extractJson(first.text)), model: first.model };
  } catch (err) {
    const second = await routeText(env, {
      ...opts,
      label: `${opts.label}.repair`,
      request: {
        ...opts.request,
        json: true,
        messages: [
          ...opts.request.messages,
          { role: "assistant", content: first.text.slice(0, 5000) || "(empty)" },
          { role: "user", content: `That was not valid JSON for the required format (${String(err.message).slice(0, 200)}). Reply with ONLY the corrected JSON object.` },
        ],
      },
    });
    return { data: validate(extractJson(second.text)), model: second.model };
  }
}

const COMPLEX = /\b(why|explain|compare|difference|analy[sz]e|prove|derive|calculate|solve|step[- ]by[- ]step|pros and cons|evaluate|strategy|plan|research|evidence)\b/i;

/** Smart routing: everyday turns use the cheap companion slot; complex reasoning uses companionDeep. */
export function companionSlot(message) {
  if (message.length > 450) return "companionDeep";
  if (COMPLEX.test(message) && message.split(/\s+/).length > 8) return "companionDeep";
  return "companion";
}

const CURRENT = /\b(today|tonight|yesterday|this (week|month|year)|latest|recent(ly)?|current(ly)?|right now|news|breaking|update[sd]?|price|prices|cost of|stock|share price|exchange rate|weather|forecast|score|match|election|who (is|are) the (current|new)|still|newest|release date|launch(ed)?|20(2[6-9]|3\d))\b/i;

/** Live search only when the question needs current information — keeps search costs low. */
export function needsLiveSearch(message) {
  return CURRENT.test(message);
}
