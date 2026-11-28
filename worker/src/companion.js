// Neura Companion: conversation management, context assembly, live search and streaming replies.
import { routeStream, routeText, companionSlot, needsLiveSearch } from "./ai.js";
import { activePrompt, VOICE_STYLE, COST_STYLE, LANGUAGE_NAMES } from "./prompts.js";
import { relevantMemories, memoryBlock, extractMemories } from "./memory.js";
import { enforceLimits } from "./usage.js";
import { getConfig } from "./config.js";
import { getPrefs } from "./prefs.js";
import { logError } from "./auth.js";
import { uid, notFound, badRequest, clip, parseJson } from "./util.js";

const HISTORY_MESSAGES = 14;
const SUMMARIZE_AFTER = 20;

const CRISIS = /\b(suicid\w*|kill myself|end my life|want to die|don'?t want to live|self[- ]?harm|hurt myself|cut myself|overdose)\b|ആത്മഹത്യ|आत्महत्या|தற்கொலை|انتحار/i;

export async function listConversations(env, userId) {
  const { results } = await env.DB.prepare("SELECT id, title, message_count, created_at, updated_at FROM conversations WHERE user_id = ? ORDER BY updated_at DESC LIMIT 100")
    .bind(userId)
    .all();
  return results;
}

export async function getConversation(env, userId, id) {
  const conv = await env.DB.prepare("SELECT id, title, message_count, created_at, updated_at FROM conversations WHERE id = ? AND user_id = ?").bind(id, userId).first();
  if (!conv) throw notFound("Conversation not found.");
  const { results } = await env.DB.prepare("SELECT id, role, content, mode, language, sources, created_at FROM messages WHERE conversation_id = ? AND user_id = ? ORDER BY created_at, rowid")
    .bind(id, userId)
    .all();
  return { ...conv, messages: results.map((m) => ({ ...m, sources: parseJson(m.sources, []) })) };
}

export async function deleteConversation(env, userId, id) {
  const r = await env.DB.prepare("DELETE FROM conversations WHERE id = ? AND user_id = ?").bind(id, userId).run();
  if (!r.meta.changes) throw notFound("Conversation not found.");
}

export async function clearConversations(env, userId) {
  await env.DB.prepare("DELETE FROM conversations WHERE user_id = ?").bind(userId).run();
}

function contextBlock(user, prefs, now) {
  const level = { adaptive: "Adapt depth to how the person writes and what they ask.", simple: "Explain very simply, like to a curious beginner.", standard: "Use a standard, educated-adult level.", expert: "The person is advanced; be precise and technical." }[prefs.knowledgeLevel];
  const lang = prefs.language === "auto" ? "Reply in the language (or language mix) the person uses." : `The person prefers ${LANGUAGE_NAMES[prefs.language]}; reply in it unless they switch.`;
  const teen = prefs.ageGroup === "teen" ? "\nThe person is a teenager: keep everything age-appropriate, encourage involving a parent, teacher or other trusted adult for serious problems, and never discuss adult content." : "";
  return `ABOUT THIS CONVERSATION
Person's first name: ${(user.name || "").split(" ")[0] || "unknown"}.
Current date and time (Bahrain, UTC+3): ${new Date(now.getTime() + 3 * 3600_000).toISOString().replace("T", " ").slice(0, 16)}.
${level} ${lang}${teen}`;
}

/**
 * Streams a Companion reply. `send` writes SSE events. Post-processing (summaries, memory) runs in waitUntil.
 */
export async function companionChat(env, ctx, user, body, send) {
  const message = clip(String(body.message ?? "").trim(), 6000);
  if (!message) throw badRequest("Please type or say something.");
  const mode = body.mode === "voice" ? "voice" : "text";
  const prefs = await getPrefs(env, user.id);
  const features = await getConfig(env, "features");
  const warnings = await enforceLimits(env, user, "llm");
  const privateMode = !prefs.saveHistory || body.private === true;

  // ── Conversation & history ──
  let conv = null;
  let history = [];
  if (!privateMode) {
    if (body.conversationId) {
      conv = await env.DB.prepare("SELECT * FROM conversations WHERE id = ? AND user_id = ?").bind(body.conversationId, user.id).first();
      if (!conv) throw notFound("Conversation not found.");
    } else {
      const id = uid();
      await env.DB.prepare("INSERT INTO conversations (id, user_id, title) VALUES (?, ?, ?)").bind(id, user.id, clip(message.replace(/\s+/g, " "), 60)).run();
      conv = { id, summary: "", message_count: 0, summarized_count: 0, memory_checked_count: 0 };
    }
    if (body.clientId) {
      const dup = await env.DB.prepare("SELECT id FROM messages WHERE conversation_id = ? AND client_id = ?").bind(conv.id, body.clientId).first();
      if (dup) throw badRequest("This message was already sent.");
    }
    const { results } = await env.DB.prepare("SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?").bind(conv.id, HISTORY_MESSAGES).all();
    history = results.reverse();
    await env.DB.prepare("INSERT INTO messages (id, conversation_id, user_id, role, content, mode, language, client_id) VALUES (?, ?, ?, 'user', ?, ?, ?, ?)")
      .bind(uid(), conv.id, user.id, message, mode, body.language ?? null, body.clientId ?? null)
      .run();
  } else {
    history = (Array.isArray(body.history) ? body.history : [])
      .slice(-HISTORY_MESSAGES)
      .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
      .map((m) => ({ role: m.role, content: clip(m.content, 3000) }));
  }
  // Anthropic requires alternating roles starting with user.
  const messages = [];
  for (const m of [...history, { role: "user", content: message }]) {
    if (messages.length && messages[messages.length - 1].role === m.role) messages[messages.length - 1].content += `\n\n${m.content}`;
    else messages.push({ ...m });
  }
  while (messages.length && messages[0].role !== "user") messages.shift();

  // ── System prompt ──
  const base = await activePrompt(env, "companion");
  const memories = await relevantMemories(env, user.id, "companion", message, prefs.companionMemory);
  const parts = [base.content, contextBlock(user, prefs, new Date()), COST_STYLE];
  if (conv?.summary) parts.push(`EARLIER IN THIS CONVERSATION (summary):\n${conv.summary}`);
  if (memories.length) parts.push(memoryBlock(memories));
  if (mode === "voice") parts.push(VOICE_STYLE);
  if (CRISIS.test(message))
    parts.push("IMPORTANT: the latest message may indicate risk of self-harm. Respond with warmth and calm. Clearly encourage contacting emergency services (999 in Bahrain, 112 in India) or a crisis line now, and reaching out to a trusted person nearby. Ask if they are safe right now. Stay with them in the conversation.");
  const search = features.liveSearch && prefs.liveSearch && needsLiveSearch(message) ? { maxUses: features.maxSearchesPerReply } : null;
  if (search) parts.push("If you use web search results, cite sources, mention dates for time-sensitive facts, and say when something is a developing or unconfirmed story.");

  const slot = companionSlot(message);
  await send("meta", { conversationId: conv?.id ?? null, private: privateMode, warnings, searching: !!search });

  let reply = "";
  let model = null;
  const sources = [];
  for await (const evt of routeStream(env, {
    slot,
    userId: user.id,
    context: "companion",
    label: "companion.chat",
    request: { system: parts.join("\n\n"), messages, maxTokens: mode === "voice" ? 700 : 1800, effort: slot === "companionDeep" ? "medium" : "low", search },
  })) {
    if (evt.type === "meta") model = evt.model;
    else if (evt.type === "text") {
      reply += evt.text;
      await send("delta", { text: evt.text });
    } else if (evt.type === "source") {
      if (!sources.some((s) => s.url === evt.source.url) && sources.length < 8) {
        sources.push(evt.source);
        await send("source", evt.source);
      }
    }
  }
  reply = reply.trim();
  let messageId = null;
  if (!privateMode && reply) {
    messageId = uid();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO messages (id, conversation_id, user_id, role, content, mode, sources, model) VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?)").bind(
        messageId, conv.id, user.id, reply, mode, JSON.stringify(sources), model,
      ),
      env.DB.prepare("UPDATE conversations SET message_count = message_count + 2, updated_at = datetime('now') WHERE id = ?").bind(conv.id),
    ]);
    ctx.waitUntil(afterTurn(env, user.id, conv.id, prefs).catch((e) => logError(env, "companion.afterTurn", e)));
  }
  await send("done", { messageId, conversationId: conv?.id ?? null, sources, model });
}

/** Rolling summary for long conversations and periodic memory extraction (cheap utility model). */
async function afterTurn(env, userId, convId, prefs) {
  const conv = await env.DB.prepare("SELECT * FROM conversations WHERE id = ?").bind(convId).first();
  if (!conv) return;
  if (conv.message_count - conv.summarized_count > SUMMARIZE_AFTER) {
    const { results } = await env.DB.prepare("SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY created_at, rowid LIMIT ? OFFSET ?")
      .bind(convId, conv.message_count - HISTORY_MESSAGES - conv.summarized_count, conv.summarized_count)
      .all();
    if (results.length) {
      const transcript = results.map((m) => `${m.role === "user" ? "Person" : "Neura"}: ${m.content}`).join("\n");
      const { text } = await routeText(env, {
        slot: "utility",
        userId,
        context: "companion",
        label: "companion.summary",
        request: {
          maxTokens: 500,
          system: "Summarise conversations for an assistant's own context. Keep facts, decisions, open questions and the person's stated feelings. Under 180 words. Plain text.",
          messages: [{ role: "user", content: `Previous summary:\n${conv.summary || "(none)"}\n\nNew part:\n${transcript.slice(-10000)}` }],
        },
      });
      await env.DB.prepare("UPDATE conversations SET summary = ?, summarized_count = ? WHERE id = ?").bind(clip(text.trim(), 2000), conv.message_count - HISTORY_MESSAGES, convId).run();
    }
  }
  if (prefs.companionMemory && conv.message_count - conv.memory_checked_count >= 8) {
    const { results } = await env.DB.prepare("SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 12").bind(convId).all();
    const transcript = results.reverse().map((m) => `${m.role === "user" ? "Person" : "Neura"}: ${m.content}`).join("\n");
    await env.DB.prepare("UPDATE conversations SET memory_checked_count = ? WHERE id = ?").bind(conv.message_count, convId).run();
    await extractMemories(env, userId, "companion", transcript);
  }
}
