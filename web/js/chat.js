// Unified conversation workspace shared by Neura Companion and Coach sessions:
// one centred reading column, a floating composer, an inline live-voice strip (orb + waveform + controls)
// and an optional immersive full-screen voice mode. All three use the same VoiceLoop, so switching
// between them never starts a new conversation or loses the transcript.

import { h, icon, toast, renderRich, plainText, clear, fmtTime } from "./ui.js";
import { Orb, Wave, stateLabel } from "./orb.js";
import { SentenceChunker } from "./voice.js";
import { themeButton } from "./app.js";

const BUSY = new Set(["thinking", "replying", "transcribing"]);
const READ_ALOUD_MAX = 1500; // characters per "Read aloud" (keeps ElevenLabs credits in check)

/**
 * @param {object} o
 * @param {"companion"|"coach"} o.context
 * @param {import("./voice.js").VoiceLoop} o.loop
 * @param {object} o.store
 * @param {string} o.title            header title ("Neura Companion", lesson title…)
 * @param {Node|string} [o.subtitle]  shown after the connection status
 * @param {string} o.assistantName
 * @param {string} o.placeholder
 * @param {Node} [o.empty]            shown until the first message
 * @param {Node[]} [o.headerActions]
 * @param {Node[]} [o.top]            under the header (stepper…)
 * @param {Node[]} [o.feedTop]        first items in the reading column (lesson card…)
 * @param {Node[]} [o.dockAbove]      above the composer (your-turn bar, session buttons…)
 * @param {Node[]} [o.meta]           small row under the composer
 * @param {(text:string)=>void} o.onSend
 * @param {()=>Promise<void>} o.startVoice   page-specific checks, then loop.startHandsFree()
 * @param {()=>boolean} o.getVoiceOut
 * @param {()=>void} o.toggleSpeaker
 * @param {[string,string]} [o.orbColors]
 */
export function createChat(o) {
  const { loop, store } = o;
  const voiceReady = !!store.me.integrations.elevenlabs;
  let state = "idle";
  let connecting = false;
  let micMuted = false;
  let online = navigator.onLine;
  const cleanups = [];

  /* ── Header ── */
  const titleEl = h("span", { class: "chat-title-t" }, o.title);
  const connEl = h("span", { class: `conn${online ? "" : " off"}` }, h("i"), online ? "Connected" : "Offline");
  const subEl = h("span", { class: "chat-sub" }, o.subtitle ?? "");
  const segText = h("button", { type: "button", "aria-pressed": "true", onclick: () => loop.handsFree && loop.stopHandsFree() }, icon("chat"), h("span", {}, "Text"));
  const segVoice = h("button", { type: "button", "aria-pressed": "false", onclick: () => !loop.handsFree && startVoice() }, icon("wave"), h("span", {}, "Voice"));
  const immersiveBtn = h("button", { class: "icon-btn btn ghost", type: "button", "aria-label": "Full-screen voice mode", "data-tip": "Full-screen voice", onclick: () => openImmersive() }, icon("expand"));
  const header = h(
    "header",
    { class: "chat-top" },
    h("button", { class: "icon-btn btn ghost menu-btn", type: "button", "aria-label": "Open menu", onclick: () => dispatchEvent(new Event("neura:menu")) }, icon("menu")),
    h("div", { class: "chat-id" }, h("span", { class: "orb-dot lg", "aria-hidden": "true" }), h("div", { class: "chat-id-txt" }, h("b", {}, titleEl), h("div", { class: "chat-status" }, connEl, subEl))),
    h("div", { class: "chat-actions" }, h("div", { class: "mode-seg", role: "group", "aria-label": "Conversation mode" }, segText, segVoice), ...(o.headerActions ?? []), voiceReady ? immersiveBtn : null, themeButton()),
  );

  /* ── Reading column ── */
  const feed = h("div", { class: "feed transcript", "aria-live": "polite", "aria-relevant": "additions" });
  const column = h("div", { class: "chat-column" }, ...(o.feedTop ?? []), o.empty ?? null, feed);
  const scroller = h("div", { class: "chat-scroll" }, column);
  const toBottom = h("button", { class: "to-bottom", type: "button", "aria-label": "Scroll to the latest message", hidden: true, onclick: () => scrollToEnd(true, true) }, icon("arrowDown"));
  let stick = true;
  scroller.addEventListener("scroll", () => {
    stick = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 90;
    toBottom.hidden = stick;
  }, { passive: true });
  function scrollToEnd(force = false, smooth = false) {
    if (force) stick = true;
    if (!stick) {
      toBottom.hidden = false;
      return;
    }
    scroller.scrollTo({ top: scroller.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  }

  /* ── Messages ── */
  let reading = null; // { btn } while a message is being read aloud
  const resetRead = () => {
    if (!reading) return;
    reading.btn.replaceChildren(icon("speaker"), h("span", {}, "Read aloud"));
    reading.btn.classList.remove("on");
    reading = null;
  };
  loop.speaker.addEventListener("idle", resetRead);

  function readAloud(text, btn) {
    if (reading?.btn === btn) {
      loop.speaker.stop();
      resetRead();
      return;
    }
    loop.speaker.stop();
    resetRead();
    let t = plainText(text);
    if (t.length > READ_ALOUD_MAX) {
      t = t.slice(0, READ_ALOUD_MAX);
      toast("Reading the first part of this answer.");
    }
    const ch = new SentenceChunker();
    const sentences = [...ch.push(t), ...ch.flush()];
    if (!sentences.length) return;
    reading = { btn };
    btn.classList.add("on");
    btn.replaceChildren(icon("stop"), h("span", {}, "Stop"));
    for (const s of sentences) loop.speaker.enqueue(s);
  }

  function actionsFor(getText) {
    const copyBtn = h("button", { type: "button", "data-tip": "Copy", onclick: async () => {
      try {
        await navigator.clipboard.writeText(plainText(getText()));
        copyBtn.replaceChildren(icon("check"), h("span", {}, "Copied"));
        setTimeout(() => copyBtn.replaceChildren(icon("copy"), h("span", {}, "Copy")), 1600);
      } catch {
        toast("Couldn't copy — select the text instead.", "bad");
      }
    } }, icon("copy"), h("span", {}, "Copy"));
    const readBtn = voiceReady ? h("button", { type: "button", "data-tip": "Read aloud", onclick: (e) => readAloud(getText(), e.currentTarget) }, icon("speaker"), h("span", {}, "Read aloud")) : null;
    const shareBtn = h("button", { type: "button", "data-tip": "Share", onclick: async () => {
      const text = plainText(getText());
      try {
        if (navigator.share) await navigator.share({ title: "Neura AI", text });
        else {
          await navigator.clipboard.writeText(text);
          toast("Copied — paste it wherever you want to share it.");
        }
      } catch (err) {
        if (err?.name !== "AbortError") toast("Couldn't share this answer.", "bad");
      }
    } }, icon("share"), h("span", {}, "Share"));
    return h("div", { class: "msg-actions", role: "group", "aria-label": "Answer actions" }, copyBtn, readBtn, shareBtn);
  }

  function addMessage(role, text = "", { sources = [], time = null, streaming = false } = {}) {
    o.empty?.remove();
    let current = text;
    const body = h("div", { class: "body prose", dir: "auto" });
    body.append(renderRich(text));
    const src = h("div", { class: "sources" });
    const setSources = (list) => {
      clear(src);
      for (const s of list) {
        let label = s.title;
        try {
          label ||= new URL(s.url).hostname;
        } catch {
          label ||= s.url;
        }
        src.append(h("a", { href: s.url, target: "_blank", rel: "noopener noreferrer", title: s.title || s.url }, label));
      }
    };
    setSources(sources);
    const timeStr = time === false ? "" : fmtTime(time);
    let el;
    let actionsSlot = null;
    if (role === "user") {
      el = h("div", { class: "msg user" }, h("div", { class: "msg-col" }, h("div", { class: "bubble" }, body), h("div", { class: "msg-time" }, timeStr)));
    } else {
      actionsSlot = h("div", { class: "actions-slot" });
      el = h(
        "div",
        { class: `msg assistant${streaming ? " streaming" : ""}` },
        h("span", { class: "orb-dot avatar", "aria-hidden": "true" }),
        h("div", { class: "msg-col" }, h("div", { class: "msg-meta" }, h("b", {}, o.assistantName), h("span", {}, timeStr)), body, src, actionsSlot),
      );
      if (!streaming && text) actionsSlot.append(actionsFor(() => current));
    }
    feed.append(el);
    scrollToEnd(role === "user");
    refreshImmersive();
    return {
      el,
      set(t) {
        current = t;
        clear(body).append(renderRich(t));
        scrollToEnd();
        refreshImmersive();
      },
      addSource(s) {
        sources.push(s);
        setSources(sources);
      },
      done() {
        el.classList.remove("streaming");
        if (actionsSlot && current.trim() && !actionsSlot.firstChild) actionsSlot.append(actionsFor(() => current));
        if (!current.trim() && role === "assistant") el.remove();
      },
    };
  }

  /* ── Live voice strip (inline) ── */
  const stripCanvas = h("canvas", { class: "strip-orb", "aria-hidden": "true" });
  const stripState = h("b", { class: "strip-state" }, stateLabel("idle", o.context));
  const stripSub = h("span", { class: "strip-sub" });
  const waveCanvas = h("canvas", { class: "wave", "aria-hidden": "true" });
  const level = () => (state === "speaking" || loop.speaker.playing ? loop.outputLevel() : micMuted ? 0 : loop.inputLevel());
  const announcer = h("div", { class: "sr-only", role: "status", "aria-live": "polite" });

  const muteBtn = h("button", { class: "icon-btn btn ghost", type: "button", "aria-label": "Mute microphone", "aria-pressed": "false", "data-tip": "Mute", onclick: () => setMuted(!micMuted) }, icon("mic"));
  const stopTalkBtn = h("button", { class: "btn small stop-talk", type: "button", hidden: true, onclick: () => {
    loop.stopSpeaking();
    resetRead();
  } }, icon("stop"), "Stop speaking");
  const speakerBtn = h("button", { class: "icon-btn btn ghost", type: "button", "aria-label": "Voice replies", "data-tip": "Voice replies", onclick: () => {
    o.toggleSpeaker();
    paintSpeaker();
  } });
  const endVoiceBtn = h("button", { class: "btn small ghost end-voice", type: "button", onclick: () => loop.stopHandsFree() }, "End voice");
  const strip = h(
    "div",
    { class: "voice-strip", hidden: true, "aria-label": "Live voice" },
    stripCanvas,
    h("div", { class: "strip-txt" }, stripState, stripSub),
    waveCanvas,
    h("div", { class: "strip-ctrls" }, stopTalkBtn, muteBtn, speakerBtn, endVoiceBtn),
  );
  const stripOrb = new Orb(stripCanvas, { hueA: o.orbColors?.[0], hueB: o.orbColors?.[1], getLevel: level });
  const wave = new Wave(waveCanvas, { getLevel: level });
  stripCanvas.addEventListener("click", () => state === "speaking" && loop.stopSpeaking());

  function paintSpeaker() {
    const on = o.getVoiceOut();
    for (const b of [speakerBtn, immSpeaker]) {
      b.replaceChildren(icon(on ? "speaker" : "speakerOff"));
      b.classList.toggle("off", !on);
      b.setAttribute("aria-pressed", String(on));
    }
  }
  function setMuted(m) {
    micMuted = m;
    loop.setMicMuted(m);
    for (const b of [muteBtn, immMute]) {
      b.replaceChildren(icon(m ? "micOff" : "mic"));
      b.classList.toggle("off", m);
      b.setAttribute("aria-pressed", String(m));
      b.setAttribute("aria-label", m ? "Unmute microphone" : "Mute microphone");
    }
    paintState();
  }

  /* ── Composer ── */
  const input = h("textarea", { rows: 1, placeholder: o.placeholder, "aria-label": "Message", enterkeyhint: "send", dir: "auto" });
  const autosize = () => {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 200)}px`;
  };
  input.addEventListener("input", autosize);
  const send = () => {
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    autosize();
    stick = true;
    o.onSend(text);
  };
  const coarse = matchMedia("(pointer: coarse)").matches;
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !coarse) {
      e.preventDefault();
      send();
    }
  });
  const micBtn = h("button", { class: "mic-btn", type: "button", "aria-label": "Start voice conversation", "data-tip": "Talk", onclick: () => (loop.handsFree ? loop.stopHandsFree() : startVoice()) }, icon("mic"));
  const sendBtn = h("button", { class: "send-btn", type: "button", "aria-label": "Send", "data-tip": "Send", onclick: () => {
    if (sendBtn.classList.contains("stop")) {
      if (loop.abort) loop.interrupt();
      else loop.stopSpeaking();
      resetRead();
      return;
    }
    send();
  } }, icon("send"));
  const voiceModeBtn = voiceReady ? h("button", { class: "icon-btn btn ghost wave-btn", type: "button", "aria-label": "Full-screen voice mode", "data-tip": "Voice mode", onclick: () => openImmersive() }, icon("wave")) : null;
  const composer = h("div", { class: "composer-box" }, input, h("div", { class: "composer-btns" }, voiceModeBtn, micBtn, sendBtn));

  const dock = h(
    "div",
    { class: "chat-dock" },
    h("div", { class: "dock-inner" }, strip, ...(o.dockAbove ?? []), composer, h("div", { class: "dock-meta" }, ...(o.meta ?? []), h("span", { class: "disclaimer" }, "Neura AI can make mistakes. Verify important information."))),
  );

  /* ── Immersive full-screen voice ── */
  const immCanvas = h("canvas", { class: "imm-orb", "aria-hidden": "true" });
  const immWave = h("canvas", { class: "wave imm-wave", "aria-hidden": "true" });
  const immState = h("div", { class: "imm-state" });
  const immSub = h("div", { class: "imm-sub" });
  const immCaption = h("div", { class: "imm-caption", dir: "auto" });
  const immTranscript = h("div", { class: "imm-transcript", hidden: true, dir: "auto" });
  const immMute = h("button", { class: "imm-btn", type: "button", "aria-label": "Mute microphone", onclick: () => setMuted(!micMuted) }, icon("mic"));
  const immMic = h("button", { class: "imm-btn main", type: "button", "aria-label": "Start listening", onclick: () => (loop.handsFree ? loop.stopHandsFree() : startVoice()) }, icon("mic"));
  const immSpeaker = h("button", { class: "imm-btn", type: "button", "aria-label": "Voice replies", onclick: () => {
    o.toggleSpeaker();
    paintSpeaker();
  } });
  const immEnd = h("button", { class: "imm-btn end", type: "button", "aria-label": "End voice session", onclick: () => {
    loop.stopHandsFree();
    closeImmersive();
  } }, icon("close"));
  const immTranscriptBtn = h("button", { class: "btn small ghost", type: "button", "aria-expanded": "false", onclick: () => {
    immTranscript.hidden = !immTranscript.hidden;
    immTranscriptBtn.setAttribute("aria-expanded", String(!immTranscript.hidden));
    immTranscriptBtn.lastChild.textContent = immTranscript.hidden ? "Show transcript" : "Hide transcript";
    refreshImmersive();
  } }, icon("list"), h("span", {}, "Show transcript"));
  const immStopTalk = h("button", { class: "btn small stop-talk", type: "button", hidden: true, onclick: () => loop.stopSpeaking() }, icon("stop"), "Stop speaking");
  const immersive = h(
    "div",
    { class: "immersive", role: "dialog", "aria-modal": "true", "aria-label": "Full-screen voice", hidden: true },
    h("div", { class: "imm-top" }, h("div", { class: "imm-title" }, h("span", { class: "orb-dot", "aria-hidden": "true" }), h("b", {}, o.title)), h("button", { class: "btn small ghost", type: "button", onclick: () => closeImmersive() }, icon("shrink"), h("span", {}, "Back to chat"))),
    h("div", { class: "imm-stage" }, immCanvas, h("div", { class: "imm-status" }, immState, immSub, immStopTalk), immWave, immCaption),
    immTranscript,
    h("div", { class: "imm-bottom" }, immTranscriptBtn, h("div", { class: "imm-ctrls" }, immMute, immMic, immSpeaker, immEnd)),
  );
  let immOrb = null;
  let immWaveObj = null;
  let lastFocus = null;
  function openImmersive() {
    if (!voiceReady) return toast("Voice isn't configured yet — please type for now.", "bad");
    lastFocus = document.activeElement;
    immersive.hidden = false;
    document.body.classList.add("imm-open");
    immOrb ??= new Orb(immCanvas, { hueA: o.orbColors?.[0], hueB: o.orbColors?.[1], getLevel: level });
    requestAnimationFrame(() => immOrb.resize());
    immWaveObj ??= new Wave(immWave, { getLevel: level, bars: 32 });
    immOrb.setState(state);
    paintState();
    refreshImmersive();
    immMic.focus();
    if (!loop.handsFree) startVoice();
  }
  function closeImmersive() {
    if (immersive.hidden) return;
    immersive.hidden = true;
    document.body.classList.remove("imm-open");
    lastFocus?.focus?.();
  }
  immCanvas.addEventListener("click", () => state === "speaking" && loop.stopSpeaking());
  function refreshImmersive() {
    if (immersive.hidden || immTranscript.hidden) return;
    const items = [...feed.querySelectorAll(".msg")].slice(-8).map((m) => {
      const who = m.classList.contains("user") ? "You" : o.assistantName;
      return h("p", {}, h("b", {}, `${who}: `), plainText(m.querySelector(".body")?.innerText ?? ""));
    });
    immTranscript.replaceChildren(...items);
    immTranscript.scrollTop = immTranscript.scrollHeight;
  }
  const onKey = (e) => {
    if (e.key === "Escape" && !immersive.hidden && state !== "speaking") closeImmersive();
  };
  addEventListener("keydown", onKey);
  cleanups.push(() => removeEventListener("keydown", onKey));

  /* ── Voice start (page decides about permissions/speaker) ── */
  async function startVoice() {
    connecting = true;
    paintState();
    try {
      await o.startVoice();
    } finally {
      connecting = false;
      paintState();
    }
  }

  /* ── State painting (real VoiceLoop events only) ── */
  function shownState() {
    if (!online) return "offline";
    if (connecting) return "connecting";
    if (micMuted && loop.handsFree && (state === "listening" || state === "idle")) return "muted";
    return state;
  }
  let lastAnnounced = "";
  function paintState(sub) {
    const st = shownState();
    const label = stateLabel(st, o.context);
    if (sub !== undefined) {
      stripSub.textContent = sub;
      immSub.textContent = sub;
    }
    stripState.textContent = label;
    immState.textContent = label;
    strip.dataset.state = st;
    immersive.dataset.state = st;
    const voiceOn = loop.handsFree || connecting;
    const wasHidden = strip.hidden;
    strip.hidden = !(voiceOn || state === "speaking");
    if (wasHidden && !strip.hidden) requestAnimationFrame(() => stripOrb.resize());
    muteBtn.hidden = !loop.handsFree;
    endVoiceBtn.hidden = !loop.handsFree;
    stopTalkBtn.hidden = state !== "speaking";
    immStopTalk.hidden = state !== "speaking";
    segText.setAttribute("aria-pressed", String(!voiceOn));
    segVoice.setAttribute("aria-pressed", String(voiceOn));
    micBtn.classList.toggle("live", voiceOn);
    micBtn.replaceChildren(icon(voiceOn ? "stop" : "mic"));
    micBtn.setAttribute("aria-label", voiceOn ? "End voice conversation" : "Start voice conversation");
    micBtn.dataset.tip = voiceOn ? "End voice" : "Talk";
    immMic.classList.toggle("live", voiceOn);
    immMic.replaceChildren(icon(voiceOn ? "stop" : "mic"));
    immMic.setAttribute("aria-label", voiceOn ? "Stop listening" : "Start listening");
    const busy = BUSY.has(state) || state === "speaking" || !!loop.abort;
    sendBtn.classList.toggle("stop", busy && !(state === "transcribing" && !loop.abort));
    sendBtn.replaceChildren(icon(sendBtn.classList.contains("stop") ? "stop" : "send"));
    sendBtn.setAttribute("aria-label", sendBtn.classList.contains("stop") ? (loop.abort ? "Stop generating" : "Stop speaking") : "Send");
    sendBtn.dataset.tip = sendBtn.classList.contains("stop") ? "Stop" : "Send";
    feed.classList.toggle("is-busy", BUSY.has(state));
    if (voiceOn && label !== lastAnnounced) {
      lastAnnounced = label;
      announcer.textContent = label;
    }
  }
  loop.addEventListener("state", (e) => {
    state = e.detail.state;
    stripOrb.setState(state);
    immOrb?.setState(state);
    paintState(e.detail.sub ?? "");
  });
  loop.addEventListener("error", () => {
    if (connecting) {
      strip.dataset.state = "failed";
      stripState.textContent = stateLabel("failed", o.context);
    }
  });
  const onOnline = () => {
    online = navigator.onLine;
    connEl.className = online ? "conn" : "conn off";
    connEl.lastChild.textContent = online ? "Connected" : "Offline";
    paintState();
  };
  addEventListener("online", onOnline);
  addEventListener("offline", onOnline);
  cleanups.push(() => {
    removeEventListener("online", onOnline);
    removeEventListener("offline", onOnline);
  });

  // "Want to know more?" cards send their question as a typed message.
  feed.addEventListener("click", (e) => {
    const card = e.target.closest?.(".ask-card");
    if (!card) return;
    stick = true;
    o.onSend(card.dataset.ask);
  });

  paintSpeaker();
  paintState("");

  const el = h(
    "div",
    { class: `chat-page${o.context === "coach" ? " coach-mode" : ""}` },
    header,
    ...(o.top ?? []),
    h("div", { class: "chat-body" }, scroller, toBottom),
    dock,
    immersive,
    announcer,
  );

  return {
    el,
    feed,
    input,
    addMessage,
    scrollToEnd,
    setTitle(t) {
      titleEl.textContent = t;
    },
    setSubtitle(t) {
      subEl.replaceChildren(t ?? "");
    },
    setCaption(t) {
      immCaption.textContent = t ?? "";
    },
    setSub(t) {
      paintState(t);
    },
    prefill(text) {
      input.value = text;
      autosize();
      input.focus();
    },
    focus() {
      if (!coarse) input.focus();
    },
    destroy() {
      stripOrb.destroy();
      wave.destroy();
      immOrb?.destroy();
      immWaveObj?.destroy();
      document.body.classList.remove("imm-open");
      loop.speaker.removeEventListener("idle", resetRead);
      for (const fn of cleanups) fn();
    },
  };
}
