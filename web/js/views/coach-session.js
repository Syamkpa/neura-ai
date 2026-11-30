import { api, stream, clientId } from "../api.js";
import { h, icon, toast, clear } from "../ui.js";
import { VoiceLoop } from "../voice.js";
import { createChat } from "../chat.js";

export async function render({ params, store, navigate, onLeave }) {
  const id = params[0];
  let sess = await api(`/api/coach/sessions/${id}`);
  if (sess.status === "completed" && sess.report) {
    navigate(`#/report/${id}`);
    return { content: h("div") };
  }

  const stepper = h("div", { class: "stepper", "aria-label": "Session progress" });
  const turnBox = h("div", { class: "your-turn", hidden: true });
  const timerEl = h("span", { class: "timer" }, "0:00");
  const metricsEl = h("span", { class: "tiny live-metrics" });
  let timer = null;
  let started = 0;

  function renderStepper() {
    clear(stepper);
    const idx = sess.flow.findIndex((f) => f.key === sess.stage);
    sess.flow.forEach((f, i) => stepper.append(h("div", { class: `s ${i < idx ? "done" : i === idx ? "now" : ""}`, "aria-current": i === idx ? "step" : null }, h("i"), h("span", {}, f.title))));
    // Phones show the bars only, plus "Stage 3 of 9 · Practise" in one line.
    if (idx >= 0) stepper.append(h("div", { class: "stepper-now" }, `Stage ${idx + 1} of ${sess.flow.length} · ${sess.flow[idx].title}`));
    chat?.setSubtitle(idx >= 0 ? `Stage ${idx + 1} of ${sess.flow.length} · ${sess.flow[idx].title}` : sess.title);
  }
  let chat = null;

  function setTurn(on) {
    turnBox.hidden = !on;
    clearInterval(timer);
    if (on) {
      started = Date.now();
      timerEl.textContent = "0:00";
      timer = setInterval(() => {
        const sec = Math.floor((Date.now() - started) / 1000);
        timerEl.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
      }, 500);
    }
  }
  onLeave(() => clearInterval(timer));

  function addMessage(role, text = "", opts = {}) {
    const m = chat.addMessage(role, text, opts);
    return Object.assign((t) => m.set(t), { done: () => m.done() });
  }

  let readyToComplete = false;
  const completeBtn = h("button", { class: "btn small", onclick: () => complete() }, icon("check"), sess.kind === "lesson" ? "Complete lesson" : "Finish session");

  const loop = new VoiceLoop({
    context: "coach",
    getPrefs: () => store.me.prefs,
    getFeatures: () => store.me.features ?? {},
    silenceMs: 1500, // learners pause to think; don't cut them off
    respond: async ({ text, mode, speech, silent, signal, onDelta }) => {
      if (!silent && text) addMessage("user", text);
      setTurn(false);
      const set = addMessage("assistant", "", { streaming: true });
      let reply = "";
      try {
      await stream(
        `/api/coach/sessions/${id}/turn`,
        { message: text, mode, speech, clientId: text ? clientId() : undefined },
        {
          onMeta: (m) => {
            if (m.stage && m.stage !== sess.stage) {
              sess.stage = m.stage;
              renderStepper();
            }
            if (m.working) chat.setSub(m.working);
          },
          onDelta: (t) => {
            reply += t;
            set(reply);
            chat.setCaption(reply.slice(-160));
            onDelta(t);
          },
          onDone: (d) => {
            if (d.stage && d.stage !== sess.stage) {
              sess.stage = d.stage;
              renderStepper();
            }
            setTurn(!!d.awaitingExercise);
            if (d.lastMetrics && store.me.prefs.realtimeAssessment && d.lastMetrics.wordsPerMinute)
              metricsEl.textContent = `Last answer: ${d.lastMetrics.wordsPerMinute} words/min · ${d.lastMetrics.fillerCount} filler words · ${d.lastMetrics.longPauseCount ?? 0} long pauses`;
            if (d.readyToComplete) {
              readyToComplete = true;
              completeBtn.classList.add("primary");
              toast("This session is ready to complete.");
            }
            if (d.completed) {
              setTimeout(() => navigate(`#/report/${id}`), 4500);
            }
            if (d.advanced && !d.readyToComplete) setTimeout(() => loop.send("", { silent: true, mode: loop.handsFree ? "voice" : "text" }), 600);
          },
        },
        signal,
      );
      } finally {
        set.done();
        chat.setCaption("");
      }
    },
  });

  loop.addEventListener("state", (e) => {
    if (e.detail.state === "hearing" && !turnBox.hidden) started = Date.now();
  });
  // Stop the coach talking with the Esc key. Listening carries on.
  const onEsc = (e) => e.key === "Escape" && loop.state === "speaking" && loop.stopSpeaking();
  addEventListener("keydown", onEsc);
  onLeave(() => removeEventListener("keydown", onEsc));
  loop.addEventListener("heard", (e) => chat.setCaption(`“${e.detail.text}”`));
  loop.addEventListener("error", (e) => toast(e.detail, "bad"));
  loop.addEventListener("notice", (e) => toast(e.detail));

  const voiceReady = !!store.me.integrations.elevenlabs;
  let voiceOut = voiceReady;
  loop.setVoiceOut(voiceOut);
  const toggleSpeaker = () => {
    if (!voiceReady) return toast("Voice isn't configured yet — text only.", "bad");
    voiceOut = !voiceOut;
    loop.setVoiceOut(voiceOut);
    toast(voiceOut ? "Coach voice on" : "Coach voice off — text only");
  };

  async function complete() {
    loop.stopHandsFree();
    completeBtn.disabled = true;
    completeBtn.replaceChildren(h("span", { class: "spinner" }), " Scoring…");
    try {
      await api(`/api/coach/sessions/${id}/complete`, { method: "POST" });
      navigate(`#/report/${id}`);
    } catch (err) {
      toast(err.message, "bad");
      completeBtn.disabled = false;
      completeBtn.replaceChildren(icon("check"), "Complete lesson");
    }
  }

  const scripted = sess.kind === "initial" || sess.kind === "assessment";

  turnBox.append(h("div", {}, h("b", {}, "Your turn"), h("div", { class: "tiny" }, "Speak naturally — take your time. The coach waits for a pause before replying.")), timerEl);

  const lesson = sess.lesson;
  const controls = h(
    "div",
    { class: "session-ctrls", role: "group", "aria-label": "Session controls" },
    h("button", { class: "btn small ghost", onclick: () => loop.send("Could you please repeat the exercise?", { mode: loop.handsFree ? "voice" : "text" }) }, icon("repeat"), "Repeat exercise"),
    scripted ? null : h("button", { class: "btn small ghost", onclick: async () => {
      const r = await api(`/api/coach/sessions/${id}/advance`, { method: "POST" });
      if (r.readyToComplete) return complete();
      sess.stage = r.stage;
      renderStepper();
      setTurn(false);
      loop.send("", { silent: true, mode: loop.handsFree ? "voice" : "text" });
    } }, icon("next"), "Next stage"),
    h("button", { class: "btn small ghost", onclick: async () => {
      loop.stopHandsFree();
      await api(`/api/coach/sessions/${id}/pause`, { method: "POST" });
      toast("Paused. You can continue from the Coach page.");
      navigate("#/coach");
    } }, icon("pause"), "Pause"),
    scripted ? null : completeBtn,
    h("button", { class: "btn small ghost danger", onclick: async () => {
      if (!confirm("End this session without a report?")) return;
      loop.stopHandsFree();
      await api(`/api/coach/sessions/${id}/end`, { method: "POST" });
      navigate("#/coach");
    } }, "End session"),
  );

  const lessonCard = h(
    "details",
    { class: "lesson-card", open: !matchMedia("(max-width: 860px)").matches },
    h("summary", {}, h("span", { class: "lc-ic", "aria-hidden": "true" }, icon("cap")), h("span", { class: "lc-t" }, h("b", {}, lesson ? lesson.title : sess.title), h("span", { class: "tiny" }, lesson ? (lesson.technique ? `Technique: ${lesson.technique}` : "Lesson") : scripted ? "Answer each question; your answers are scored together at the end." : `About ${sess.targetMinutes} minutes`)), icon("chevronDown")),
    lesson?.objectives?.length ? h("div", { class: "lc-body" }, h("div", { class: "tiny" }, "Objectives"), h("ul", {}, lesson.objectives.map((ob) => h("li", {}, ob)))) : null,
  );

  chat = createChat({
    context: "coach",
    loop,
    store,
    title: sess.title,
    subtitle: "",
    assistantName: "Neura Coach",
    placeholder: "Type your answer…",
    orbColors: ["#8246df", "#6f7cff"],
    headerActions: [h("a", { class: "btn small ghost hide-sm", href: "#/progress" }, icon("progress"), h("span", {}, "Progress"))],
    top: [stepper],
    feedTop: [lessonCard],
    dockAbove: [turnBox, controls],
    meta: [metricsEl],
    onSend: (text) => loop.send(text, { mode: "text" }),
    startVoice: async () => {
      if (!voiceReady) return toast("Voice isn't configured yet — please type for now.", "bad");
      if (!voiceOut) toggleSpeaker(); // talking by voice turns the coach's voice on
      try {
        await loop.startHandsFree();
      } catch (err) {
        toast(err.name === "NotAllowedError" ? "Microphone permission was blocked. Allow it in your browser settings, or type instead." : err.message, "bad");
      }
    },
    getVoiceOut: () => voiceOut,
    toggleSpeaker,
  });
  onLeave(() => {
    loop.stopHandsFree();
    chat.destroy();
  });
  for (const m of sess.messages) addMessage(m.role, m.content, { time: m.created_at ?? false });
  requestAnimationFrame(() => chat.scrollToEnd(true));
  const content = chat.el;

  renderStepper();
  if (sess.awaitingExercise) setTurn(true);
  if (!sess.messages.length) queueMicrotask(() => loop.send("", { silent: true, mode: "text" }));
  return { content, full: true };
}
