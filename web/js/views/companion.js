import { api, stream, clientId } from "../api.js";
import { h, icon, toast, renderRich, clear, fmtDateTime } from "../ui.js";
import { Orb, stateLabel } from "../orb.js";
import { VoiceLoop } from "../voice.js";

export async function render({ params, store, navigate, onLeave }) {
  const prefs = store.me.prefs;
  let conversationId = params[0] ?? null;
  const privateMode = !prefs.saveHistory;
  const localHistory = [];
  let title = "New conversation";

  const transcript = h("div", { class: "transcript", "aria-live": "polite" });
  const caption = h("div", { class: "live-caption" });
  const stateEl = h("div", { class: "state" }, stateLabel("idle", "companion"));
  const subEl = h("div", { class: "sub" });
  const titleEl = h("div", { class: "title" }, title);
  const conn = h("span", { class: "conn" }, h("i"), navigator.onLine ? "Connected" : "Offline");
  const canvas = h("canvas", { "aria-hidden": "true" });
  const stopTalkBtn = h("button", { class: "btn small stop-talk", type: "button", hidden: true, onclick: () => loop.stopSpeaking() }, icon("stop"), "Stop speaking");

  function addMessage(role, text = "", sources = []) {
    const body = h("div", { class: "body" });
    body.append(renderRich(text));
    const src = h("div", { class: "sources" });
    const el = h("div", { class: `msg ${role}` }, h("div", { class: "who" }, role === "user" ? "You" : "Neura"), body, src);
    const setSources = (list) => {
      clear(src);
      for (const s of list) src.append(h("a", { href: s.url, target: "_blank", rel: "noopener noreferrer", title: s.title }, s.title || new URL(s.url).hostname));
    };
    setSources(sources);
    transcript.append(el);
    transcript.scrollTop = transcript.scrollHeight;
    return {
      set(t) {
        clear(body).append(renderRich(t));
        transcript.scrollTop = transcript.scrollHeight;
      },
      addSource(s) {
        sources.push(s);
        setSources(sources);
      },
    };
  }

  if (conversationId) {
    try {
      const conv = await api(`/api/companion/conversations/${conversationId}`);
      title = conv.title;
      titleEl.textContent = title;
      for (const m of conv.messages) addMessage(m.role, m.content, m.sources);
    } catch (err) {
      toast(err.message, "bad");
      conversationId = null;
    }
  }
  if (!transcript.children.length) {
    transcript.append(h("div", { class: "empty" }, h("p", {}, "Say hello, ask a question, or talk through something on your mind."), privateMode ? h("p", { class: "tiny" }, "Private mode is on: this conversation won't be saved.") : null));
  }

  const loop = new VoiceLoop({
    context: "companion",
    getPrefs: () => store.me.prefs,
    getFeatures: () => store.me.features ?? {},
    silenceMs: 850,
    respond: async ({ text, mode, signal, onDelta }) => {
      transcript.querySelector(".empty")?.remove();
      addMessage("user", text);
      const bubble = addMessage("assistant", "");
      let reply = "";
      await stream(
        "/api/companion/chat",
        { conversationId, message: text, mode, clientId: clientId(), language: loop.lang, private: privateMode || undefined, history: privateMode ? localHistory.slice(-14) : undefined },
        {
          onMeta: (m) => {
            if (m.conversationId && !conversationId) {
              conversationId = m.conversationId;
              history.replaceState(null, "", `#/companion/${conversationId}`);
              titleEl.textContent = text.slice(0, 60);
            }
            if (m.searching) subEl.textContent = "Checking live sources…";
            for (const w of m.warnings ?? []) toast(w);
          },
          onDelta: (t) => {
            reply += t;
            bubble.set(reply);
            caption.textContent = reply.slice(-180);
            onDelta(t);
          },
          onSource: (s) => bubble.addSource(s),
        },
        signal,
      );
      if (privateMode) localHistory.push({ role: "user", content: text }, { role: "assistant", content: reply });
      caption.textContent = "";
    },
  });

  const orb = new Orb(canvas, { getLevel: () => (loop.state === "speaking" ? loop.outputLevel() : loop.inputLevel()) });
  onLeave(() => {
    orb.destroy();
    loop.stopHandsFree();
  });
  loop.addEventListener("state", (e) => {
    orb.setState(e.detail.state);
    stateEl.textContent = stateLabel(e.detail.state, "companion");
    subEl.textContent = e.detail.sub ?? "";
    micBtn.classList.toggle("live", loop.handsFree);
    micBtn.setAttribute("aria-label", loop.handsFree ? "Stop hands-free conversation" : "Start hands-free conversation");
    micBtn.replaceChildren(icon(loop.handsFree ? "stop" : "mic"));
    stopTalkBtn.hidden = e.detail.state !== "speaking";
  });
  // Stop Neura talking: the button, a tap on the orb, or the Esc key. Listening carries on.
  canvas.addEventListener("click", () => loop.state === "speaking" && loop.stopSpeaking());
  const onEsc = (e) => e.key === "Escape" && loop.state === "speaking" && loop.stopSpeaking();
  addEventListener("keydown", onEsc);
  onLeave(() => removeEventListener("keydown", onEsc));
  loop.addEventListener("heard", (e) => (caption.textContent = `“${e.detail.text}”`));
  loop.addEventListener("error", (e) => toast(e.detail, "bad"));
  loop.addEventListener("notice", (e) => toast(e.detail));

  const onOnline = () => {
    conn.className = navigator.onLine ? "conn" : "conn off";
    conn.lastChild.textContent = navigator.onLine ? "Connected" : "Offline";
  };
  addEventListener("online", onOnline);
  addEventListener("offline", onOnline);
  onLeave(() => {
    removeEventListener("online", onOnline);
    removeEventListener("offline", onOnline);
  });

  const micBtn = h("button", { class: "mic-main", "aria-label": "Start hands-free conversation", onclick: async () => {
    if (loop.handsFree) return loop.stopHandsFree();
    if (!store.me.integrations.elevenlabs) return toast("Voice isn't configured yet — please type for now.", "bad");
    if (!voiceOut) setSpeaker(true, { announce: false }); // talking by voice turns Neura's voice on
    try {
      await loop.startHandsFree();
    } catch (err) {
      toast(err.name === "NotAllowedError" ? "Microphone permission was blocked. Allow it in your browser settings, or type instead." : err.message, "bad");
    }
  } }, icon("mic"));
  let micMuted = false;
  const muteBtn = h("button", { class: "btn icon-btn", "aria-label": "Mute microphone", "aria-pressed": "false", onclick: () => {
    micMuted = !micMuted;
    loop.setMicMuted(micMuted);
    muteBtn.replaceChildren(icon(micMuted ? "micOff" : "mic"));
    muteBtn.classList.toggle("off", micMuted);
    muteBtn.setAttribute("aria-pressed", String(micMuted));
  } }, icon("mic"));
  // Speaker button: on = Neura speaks its replies (to typed or spoken questions); off = text only. Remembered in Settings.
  const voiceReady = !!store.me.integrations.elevenlabs;
  let voiceOut = voiceReady && store.me.prefs.voiceReplies !== false;
  loop.setVoiceOut(voiceOut);
  const setSpeaker = (on, { announce = true } = {}) => {
    voiceOut = on && voiceReady;
    loop.setVoiceOut(voiceOut);
    voiceBtn.replaceChildren(icon(voiceOut ? "speaker" : "speakerOff"));
    voiceBtn.classList.toggle("off", !voiceOut);
    voiceBtn.setAttribute("aria-pressed", String(voiceOut));
    store.me.prefs.voiceReplies = voiceOut;
    api("/api/me/prefs", { method: "PUT", body: { voiceReplies: voiceOut } }).catch(() => {});
    if (announce) toast(voiceOut ? "Voice replies on" : "Voice replies off — replies will be text only");
  };
  const voiceBtn = h("button", { class: `btn icon-btn${voiceOut ? "" : " off"}`, "aria-label": "Voice replies", "aria-pressed": String(voiceOut), onclick: () => {
    if (!voiceReady) return toast("Voice isn't configured yet — replies are text only.", "bad");
    setSpeaker(!voiceOut);
  } }, icon(voiceOut ? "speaker" : "speakerOff"));
  const endBtn = h("button", { class: "btn small", onclick: () => {
    loop.stopHandsFree();
    navigate("#/");
  } }, "End conversation");

  const input = h("textarea", { rows: 1, placeholder: "Type a message…", "aria-label": "Message" });
  const sendText = () => {
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    loop.send(text, { mode: "text" });
  };
  // "Want to know more?" cards send their question as a typed message.
  transcript.addEventListener("click", (e) => {
    const card = e.target.closest?.(".ask-card");
    if (!card) return;
    loop.send(card.dataset.ask, { mode: "text" });
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendText();
    }
  });

  const voiceSelect = h("select", { "aria-label": "Companion voice", style: { width: "auto" }, onchange: async (e) => {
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
            if (c.id === conversationId) navigate("#/companion");
          } }, icon("trash"))))
        : h("p", { class: "muted" }, "No saved conversations yet."),
    );
    document.body.append(drawer);
  };

  const content = h(
    "div",
    { class: "voice-page" },
    h(
      "section",
      { class: "voice-stage", "aria-label": "Voice conversation" },
      h("div", { class: "voice-top" }, titleEl, h("div", { class: "row" }, conn, h("button", { class: "btn small ghost", onclick: openHistory }, icon("list"), "History"), h("a", { class: "btn small", href: "#/companion", onclick: () => setTimeout(() => location.reload(), 0) }, icon("plus"), "New"))),
      h("div", { class: "orb-wrap" }, canvas, h("div", { class: "state-line" }, stateEl, subEl, stopTalkBtn)),
      caption,
      h("div", { class: "controls" }, muteBtn, micBtn, voiceBtn),
      h("div", { class: "composer stage-composer" }, input, h("button", { class: "btn primary icon-btn", "aria-label": "Send", onclick: sendText }, icon("send"))),
      h("p", { class: "tiny mode-hint" }, "Talk with the mic for voice replies, or type for text replies."),
      h("div", { class: "row stage-extras", style: { justifyContent: "center", paddingBottom: "18px" } }, voiceSelect, h("a", { class: "btn small ghost", href: "#/settings" }, "Memory settings"), endBtn),
      !store.me.integrations.elevenlabs ? h("p", { class: "tiny no-voice-note", style: { textAlign: "center" } }, "Voice isn't configured yet — you can still type.") : null,
    ),
    h(
      "aside",
      { class: "side-panel", "aria-label": "Transcript" },
      h("div", { class: "side-head" }, h("b", {}, "Transcript"), privateMode ? h("span", { class: "badge" }, "Private mode") : h("span", { class: "tiny" }, store.me.prefs.companionMemory ? "Memory on" : "Memory off")),
      transcript,
    ),
  );
  return { content, full: true };
}
