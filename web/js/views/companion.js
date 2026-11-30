import { api, stream, clientId } from "../api.js";
import { h, icon, toast, fmtDateTime } from "../ui.js";
import { VoiceLoop } from "../voice.js";
import { createChat } from "../chat.js";

export async function render({ params, store, navigate, onLeave }) {
  const prefs = store.me.prefs;
  let conversationId = params[0] ?? null;
  const privateMode = !prefs.saveHistory;
  const localHistory = [];
  const prefill = new URLSearchParams(location.hash.split("?")[1] ?? "").get("q");

  const loop = new VoiceLoop({
    context: "companion",
    getPrefs: () => store.me.prefs,
    getFeatures: () => store.me.features ?? {},
    silenceMs: 850,
    respond: async ({ text, mode, signal, onDelta }) => {
      chat.addMessage("user", text);
      const bubble = chat.addMessage("assistant", "", { streaming: true });
      let reply = "";
      try {
        await stream(
          "/api/companion/chat",
          { conversationId, message: text, mode, clientId: clientId(), language: loop.lang, private: privateMode || undefined, history: privateMode ? localHistory.slice(-14) : undefined },
          {
            onMeta: (m) => {
              if (m.conversationId && !conversationId) {
                conversationId = m.conversationId;
                history.replaceState(null, "", `#/companion/${conversationId}`);
                chat.setSubtitle(text.slice(0, 60));
                dispatchEvent(new Event("neura:recent"));
              }
              if (m.searching) chat.setSub("Checking live sources…");
              for (const w of m.warnings ?? []) toast(w);
            },
            onDelta: (t) => {
              reply += t;
              bubble.set(reply);
              chat.setCaption(reply.slice(-180));
              onDelta(t);
            },
            onSource: (s) => bubble.addSource(s),
          },
          signal,
        );
        if (privateMode) localHistory.push({ role: "user", content: text }, { role: "assistant", content: reply });
      } finally {
        bubble.done();
        chat.setCaption("");
      }
    },
  });

  // Speaker: on = Neura speaks its replies to spoken questions; off = text only. Remembered in Settings.
  const voiceReady = !!store.me.integrations.elevenlabs;
  let voiceOut = voiceReady && store.me.prefs.voiceReplies !== false;
  loop.setVoiceOut(voiceOut);
  const setSpeaker = (on, { announce = true } = {}) => {
    voiceOut = on && voiceReady;
    loop.setVoiceOut(voiceOut);
    store.me.prefs.voiceReplies = voiceOut;
    api("/api/me/prefs", { method: "PUT", body: { voiceReplies: voiceOut } }).catch(() => {});
    if (announce) toast(voiceOut ? "Voice replies on" : "Voice replies off — replies will be text only");
  };

  const voiceSelect = h("select", { class: "mini-select", "aria-label": "Companion voice", onchange: async (e) => {
    store.me.prefs = await api("/api/me/prefs", { method: "PUT", body: { companionVoice: e.target.value || null } });
    toast("Voice updated");
  } }, h("option", { value: "" }, "Default voice"), store.me.voices.map((v) => h("option", { value: v.voiceId, selected: prefs.companionVoice === v.voiceId }, `${v.name} (${v.gender})`)));

  const openHistory = async () => {
    const list = await api("/api/companion/conversations");
    const sheet = h("div", { class: "sheet", role: "dialog", "aria-label": "Conversation history" });
    const drawer = h("div", { class: "drawer", onclick: (e) => e.target === drawer && drawer.remove() }, sheet);
    sheet.append(
      h("div", { class: "row between" }, h("h2", {}, "Conversations"), h("button", { class: "btn icon-btn ghost", "aria-label": "Close", onclick: () => drawer.remove() }, icon("close"))),
      list.length
        ? list.map((c) => h("div", { class: "list-item" }, h("div", { style: { minWidth: 0 } }, h("a", { href: `#/companion/${c.id}`, onclick: () => drawer.remove() }, c.title), h("div", { class: "tiny" }, fmtDateTime(c.updated_at))), h("button", { class: "btn icon-btn ghost", "aria-label": `Delete ${c.title}`, onclick: async (e) => {
            await api(`/api/companion/conversations/${c.id}`, { method: "DELETE" });
            e.target.closest(".list-item").remove();
            dispatchEvent(new Event("neura:recent"));
            if (c.id === conversationId) navigate("#/companion");
          } }, icon("trash"))))
        : h("p", { class: "muted" }, "No saved conversations yet."),
    );
    document.body.append(drawer);
  };

  const first = (store.me.user.name || "").split(" ")[0];
  const empty = h(
    "div",
    { class: "chat-empty" },
    h("span", { class: "orb-dot xl", "aria-hidden": "true" }),
    h("h2", {}, first ? `Hi ${first}, what's on your mind?` : "What's on your mind?"),
    h("p", { class: "muted" }, "Say hello, ask a question, or talk through something on your mind. Type below, or tap the microphone to talk."),
    privateMode ? h("p", { class: "badge" }, icon("lock"), "Private mode is on: this conversation won't be saved.") : null,
    !voiceReady ? h("p", { class: "tiny" }, "Voice isn't configured yet — you can still type.") : null,
  );

  const memoryBadge = privateMode
    ? h("span", { class: "badge", title: "Conversations aren't saved" }, icon("lock"), "Private mode")
    : h("a", { class: "badge subtle", href: "#/settings", title: "Saved history and memory are separate. Change in Settings." }, store.me.prefs.companionMemory ? "Memory on" : "Memory off");

  const chat = createChat({
    context: "companion",
    loop,
    store,
    title: "Neura Companion",
    subtitle: "Your AI Companion",
    assistantName: "Neura AI",
    placeholder: "Ask Neura anything…",
    empty,
    headerActions: [
      h("button", { class: "icon-btn btn ghost hide-sm", type: "button", "aria-label": "Conversation history", "data-tip": "History", onclick: openHistory }, icon("list")),
      h("a", { class: "icon-btn btn ghost new-chat-btn", href: "#/companion", "aria-label": "New conversation", "data-tip": "New conversation", onclick: (e) => {
        if (location.hash === "#/companion") {
          e.preventDefault();
          navigate("#/companion");
        }
      } }, icon("plus")),
    ],
    meta: [memoryBadge, voiceReady && store.me.voices.length ? voiceSelect : null],
    onSend: (text) => loop.send(text, { mode: "text" }),
    startVoice: async () => {
      if (!voiceReady) return toast("Voice isn't configured yet — please type for now.", "bad");
      if (!voiceOut) setSpeaker(true, { announce: false }); // talking by voice turns Neura's voice on
      try {
        await loop.startHandsFree();
      } catch (err) {
        toast(err.name === "NotAllowedError" ? "Microphone permission was blocked. Allow it in your browser settings, or type instead." : err.message, "bad");
      }
    },
    getVoiceOut: () => voiceOut,
    toggleSpeaker: () => {
      if (!voiceReady) return toast("Voice isn't configured yet — replies are text only.", "bad");
      setSpeaker(!voiceOut);
    },
  });

  if (conversationId) {
    try {
      const conv = await api(`/api/companion/conversations/${conversationId}`);
      chat.setSubtitle(conv.title);
      for (const m of conv.messages) chat.addMessage(m.role, m.content, { sources: m.sources, time: m.created_at });
      requestAnimationFrame(() => chat.scrollToEnd(true));
    } catch (err) {
      toast(err.message, "bad");
      conversationId = null;
    }
  }

  // Stop Neura talking with the Esc key. Listening carries on.
  const onEsc = (e) => e.key === "Escape" && loop.state === "speaking" && loop.stopSpeaking();
  addEventListener("keydown", onEsc);
  loop.addEventListener("heard", (e) => chat.setCaption(`“${e.detail.text}”`));
  loop.addEventListener("error", (e) => toast(e.detail, "bad"));
  loop.addEventListener("notice", (e) => toast(e.detail));
  onLeave(() => {
    removeEventListener("keydown", onEsc);
    loop.stopHandsFree();
    chat.destroy();
  });

  queueMicrotask(() => (prefill ? chat.prefill(prefill) : chat.focus()));
  return { content: chat.el, full: true };
}
