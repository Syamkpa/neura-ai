import { api, stream, clientId } from "../api.js";
import { h, icon, toast, renderRich, clear } from "../ui.js";
import { Orb, stateLabel } from "../orb.js";
import { VoiceLoop } from "../voice.js";

export async function render({ params, store, navigate, onLeave }) {
  const id = params[0];
  let sess = await api(`/api/coach/sessions/${id}`);
  const prefs = store.me.prefs;
  if (sess.status === "completed" && sess.report) {
    navigate(`#/report/${id}`);
    return { content: h("div") };
  }

  const transcript = h("div", { class: "transcript", "aria-live": "polite" });
  const caption = h("div", { class: "live-caption" });
  const stateEl = h("div", { class: "state" }, stateLabel("idle", "coach"));
  const subEl = h("div", { class: "sub" });
  const canvas = h("canvas", { "aria-hidden": "true" });
  const stopTalkBtn = h("button", { class: "btn small stop-talk", type: "button", hidden: true, onclick: () => loop.stopSpeaking() }, icon("stop"), "Stop speaking");
  const stepper = h("div", { class: "stepper", "aria-label": "Session progress" });
  const turnBox = h("div", { class: "your-turn", hidden: true });
  const timerEl = h("span", { class: "timer" }, "0:00");
  const metricsEl = h("div", { class: "tiny live-metrics", style: { textAlign: "center", minHeight: "1.2em" } });
  const sideExtras = h("div", { class: "stack side-extras", style: { padding: "0 18px 18px" } });
  let timer = null;
  let started = 0;

  function renderStepper() {
    clear(stepper);
    const idx = sess.flow.findIndex((f) => f.key === sess.stage);
    sess.flow.forEach((f, i) => stepper.append(h("div", { class: `s ${i < idx ? "done" : i === idx ? "now" : ""}`, "aria-current": i === idx ? "step" : null }, h("i"), h("span", {}, f.title))));
    // Phones show the bars only, plus "Stage 3 of 9 · Practise" in one line.
    if (idx >= 0) stepper.append(h("div", { class: "stepper-now" }, `Stage ${idx + 1} of ${sess.flow.length} · ${sess.flow[idx].title}`));
  }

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

  function addMessage(role, text = "") {
    const body = h("div", { class: "body" });
    body.append(renderRich(text));
    const el = h("div", { class: `msg ${role}` }, h("div", { class: "who" }, role === "user" ? "You" : "Coach"), body);
    transcript.append(el);
    transcript.scrollTop = transcript.scrollHeight;
    return (t) => {
      clear(body).append(renderRich(t));
      transcript.scrollTop = transcript.scrollHeight;
    };
  }
  for (const m of sess.messages) addMessage(m.role, m.content);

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
      const set = addMessage("assistant", "");
      let reply = "";
      await stream(
        `/api/coach/sessions/${id}/turn`,
        { message: text, mode, speech, clientId: text ? clientId() : undefined },
        {
          onMeta: (m) => {
            if (m.stage && m.stage !== sess.stage) {
              sess.stage = m.stage;
              renderStepper();
            }
            if (m.working) subEl.textContent = m.working;
          },
          onDelta: (t) => {
            reply += t;
            set(reply);
            caption.textContent = reply.slice(-160);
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
      caption.textContent = "";
    },
  });

  const orb = new Orb(canvas, { hueA: "#ae84ff", hueB: "#6b93ff", getLevel: () => (loop.state === "speaking" ? loop.outputLevel() : loop.inputLevel()) });
  onLeave(() => {
    orb.destroy();
    loop.stopHandsFree();
  });
  loop.addEventListener("state", (e) => {
    orb.setState(e.detail.state);
    stateEl.textContent = stateLabel(e.detail.state, "coach");
    subEl.textContent = e.detail.sub ?? "";
    micBtn.classList.toggle("live", loop.handsFree);
    micBtn.replaceChildren(icon(loop.handsFree ? "stop" : "mic"));
    micBtn.setAttribute("aria-label", loop.handsFree ? "Stop voice" : "Start voice");
    if (e.detail.state === "hearing" && !turnBox.hidden) started = Date.now();
    stopTalkBtn.hidden = e.detail.state !== "speaking";
  });
  // Stop the coach talking: the button, a tap on the orb, or the Esc key. Listening carries on.
  canvas.addEventListener("click", () => loop.state === "speaking" && loop.stopSpeaking());
  const onEsc = (e) => e.key === "Escape" && loop.state === "speaking" && loop.stopSpeaking();
  addEventListener("keydown", onEsc);
  onLeave(() => removeEventListener("keydown", onEsc));
  loop.addEventListener("heard", (e) => (caption.textContent = `“${e.detail.text}”`));
  loop.addEventListener("error", (e) => toast(e.detail, "bad"));
  loop.addEventListener("notice", (e) => toast(e.detail));

  const micBtn = h("button", { class: "mic-main", "aria-label": "Start voice", onclick: async () => {
    if (loop.handsFree) return loop.stopHandsFree();
    if (!store.me.integrations.elevenlabs) return toast("Voice isn't configured yet — please type for now.", "bad");
    if (!voiceOut) voiceBtn.click(); // talking by voice turns the coach's voice on
    try {
      await loop.startHandsFree();
    } catch (err) {
      toast(err.name === "NotAllowedError" ? "Microphone permission was blocked. Allow it in your browser settings, or type instead." : err.message, "bad");
    }
  } }, icon("mic"));
  let micMuted = false;
  const muteBtn = h("button", { class: "btn icon-btn", "aria-label": "Mute microphone", onclick: () => {
    micMuted = !micMuted;
    loop.setMicMuted(micMuted);
    muteBtn.replaceChildren(icon(micMuted ? "micOff" : "mic"));
    muteBtn.classList.toggle("off", micMuted);
  } }, icon("mic"));
  const voiceReady = !!store.me.integrations.elevenlabs;
  let voiceOut = voiceReady;
  loop.setVoiceOut(voiceOut);
  const voiceBtn = h("button", { class: "btn icon-btn", "aria-label": "Coach voice on or off", onclick: () => {
    voiceOut = !voiceOut;
    loop.setVoiceOut(voiceOut);
    voiceBtn.replaceChildren(icon(voiceOut ? "speaker" : "speakerOff"));
    voiceBtn.classList.toggle("off", !voiceOut);
    toast(voiceOut ? "Coach voice on" : "Coach voice off — text only");
  } }, icon(voiceOut ? "speaker" : "speakerOff"));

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
  const input = h("textarea", { rows: 1, placeholder: "Type your answer…", "aria-label": "Your answer" });
  const sendText = () => {
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    loop.send(text, { mode: "text" });
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendText();
    }
  });

  turnBox.append(h("div", {}, h("b", {}, "Your turn"), h("div", { class: "tiny" }, "Speak naturally — take your time. The coach waits for a pause before replying.")), timerEl);

  const lesson = sess.lesson;
  const controls = h(
    "div",
    { class: "row stage-extras", style: { justifyContent: "center", paddingBottom: "18px" } },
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

  const content = h(
    "div",
    { class: "voice-page coach-mode" },
    h(
      "section",
      { class: "voice-stage", "aria-label": "Coaching session" },
      h("div", { class: "voice-top" }, h("div", { class: "title" }, sess.title), h("a", { class: "btn small ghost", href: "#/progress" }, "Progress")),
      stepper,
      h("div", { class: "orb-wrap" }, canvas, h("div", { class: "state-line" }, stateEl, subEl, stopTalkBtn)),
      turnBox,
      caption,
      metricsEl,
      h("div", { class: "controls" }, muteBtn, micBtn, voiceBtn),
      h("div", { class: "composer stage-composer" }, input, h("button", { class: "btn primary icon-btn", "aria-label": "Send", onclick: sendText }, icon("send"))),
      h("p", { class: "tiny mode-hint" }, "Speak to practise with voice, or type for text replies."),
      controls,
    ),
    h(
      "aside",
      { class: "side-panel", "aria-label": "Lesson and transcript" },
      lesson
        ? h("div", { class: "lesson-box" }, h("b", {}, lesson.title), lesson.technique ? h("div", { class: "tiny" }, `Technique: ${lesson.technique}`) : null, lesson.objectives?.length ? h("ul", {}, lesson.objectives.map((o) => h("li", {}, o))) : null)
        : h("div", { class: "lesson-box" }, h("b", {}, sess.title), h("div", { class: "tiny" }, scripted ? "Answer each question; your answers are scored together at the end." : `About ${sess.targetMinutes} minutes`)),
      transcript,
      sideExtras,
    ),
  );

  renderStepper();
  if (sess.awaitingExercise) setTurn(true);
  if (!sess.messages.length) queueMicrotask(() => loop.send("", { silent: true, mode: "text" }));
  return { content, full: true };
}
