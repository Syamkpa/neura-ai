// Real-time voice: microphone capture with voice-activity detection, barge-in, an echo guard,
// WAV encoding for speech-to-text, and a sentence-pipelined text-to-speech player.
import { api, ApiError } from "./api.js";
import { detectScriptLang } from "./ui.js";

const TARGET_RATE = 16000;

function encodeWav(samples, rate) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const w = (o, str) => [...str].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF");
  v.setUint32(4, 36 + samples.length * 2, true);
  w(8, "WAVE");
  w(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  w(36, "data");
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const x = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
  }
  return new Blob([buf], { type: "audio/wav" });
}

function downsample(chunks, fromRate) {
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const all = new Float32Array(total);
  let o = 0;
  for (const c of chunks) {
    all.set(c, o);
    o += c.length;
  }
  if (fromRate === TARGET_RATE) return all;
  const ratio = fromRate / TARGET_RATE;
  const out = new Float32Array(Math.floor(total / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(total, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += all[j];
    out[i] = sum / Math.max(1, end - start);
  }
  return out;
}

/** Microphone + voice activity detection. Emits: level, speechstart, utterance {blob, durationMs}, bargein, error. */
export class VoiceEngine extends EventTarget {
  constructor({ silenceMs = 900, maxUtteranceMs = 90000, minSpeechMs = 600 } = {}) {
    super();
    this.silenceMs = silenceMs;
    this.maxUtteranceMs = maxUtteranceMs;
    this.minSpeechMs = minSpeechMs;
    this.mode = "off"; // off | listening | paused | guard (assistant speaking: only barge-in)
    this.muted = false;
    this.floor = 0.004;
    this.capturing = false;
    this.chunks = [];
    this.preRoll = [];
    this.above = 0;
    this.below = 0;
    this.frameAcc = [];
    this.level = 0;
    this.bargeIn = true;
  }

  get ready() {
    return !!this.ctx;
  }

  async open() {
    if (this.ctx) return;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser can't use the microphone. Try Chrome, Edge or Safari.");
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (this.ctx.state === "suspended") await this.ctx.resume();
    this.rate = this.ctx.sampleRate;
    this.source = this.ctx.createMediaStreamSource(this.stream);
    const onSamples = (data) => this.#onSamples(data);
    if (this.ctx.audioWorklet) {
      await this.ctx.audioWorklet.addModule(new URL("./capture-worklet.js", import.meta.url));
      this.node = new AudioWorkletNode(this.ctx, "neura-capture");
      this.node.port.onmessage = (e) => onSamples(e.data);
    } else {
      this.node = this.ctx.createScriptProcessor(2048, 1, 1);
      this.node.onaudioprocess = (e) => onSamples(new Float32Array(e.inputBuffer.getChannelData(0)));
    }
    const sink = this.ctx.createGain();
    sink.gain.value = 0;
    this.source.connect(this.node);
    this.node.connect(sink).connect(this.ctx.destination);
  }

  close() {
    this.mode = "off";
    this.capturing = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    try {
      this.node?.disconnect();
      this.source?.disconnect();
    } catch {
      /* ignore */
    }
    this.ctx?.close().catch(() => {});
    this.ctx = null;
  }

  setMuted(m) {
    this.muted = m;
    this.stream?.getAudioTracks().forEach((t) => (t.enabled = !m));
    if (m && this.capturing) this.#reset();
  }

  listen() {
    this.mode = "listening";
  }
  pause() {
    this.mode = "paused";
    if (this.capturing) this.#reset();
  }
  guard() {
    // Assistant is talking: keep watching for the user interrupting (barge-in).
    this.mode = "guard";
    if (this.capturing) this.#reset();
  }

  #reset() {
    this.capturing = false;
    this.chunks = [];
    this.above = 0;
    this.below = 0;
  }

  #onSamples(data) {
    if (this.mode === "off") return;
    this.frameAcc.push(data);
    const frameLen = Math.round(this.rate * 0.02);
    let len = this.frameAcc.reduce((s, c) => s + c.length, 0);
    while (len >= frameLen) {
      const all = downsampleFrame(this.frameAcc, frameLen);
      this.frameAcc = all.rest;
      len = this.frameAcc.reduce((s, c) => s + c.length, 0);
      this.#onFrame(all.frame);
    }
  }

  #onFrame(frame) {
    let sum = 0;
    for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
    const rms = this.muted ? 0 : Math.sqrt(sum / frame.length);
    this.level = this.level * 0.7 + rms * 0.3;
    this.dispatchEvent(new CustomEvent("level", { detail: this.level }));

    // pre-roll keeps ~400 ms so the first syllable isn't cut off
    this.preRoll.push(frame);
    if (this.preRoll.length > 20) this.preRoll.shift();

    if (this.mode === "paused" || this.muted) return;
    const guard = this.mode === "guard";
    if (!this.capturing) this.floor = Math.max(0.0015, Math.min(0.05, this.floor * 0.995 + rms * 0.005));
    const startT = guard ? Math.max(0.035, this.floor * 5) : Math.max(0.012, this.floor * 3.2);
    const needFrames = guard ? 15 : 6;

    if (!this.capturing) {
      if (rms > startT) this.above++;
      else this.above = Math.max(0, this.above - 1);
      if (this.above >= needFrames) {
        if (guard && !this.bargeIn) {
          this.above = 0;
          return;
        }
        this.capturing = true;
        this.below = 0;
        this.chunks = [...this.preRoll];
        this.speechFrames = this.above;
        this.startedAt = performance.now() - this.preRoll.length * 20;
        if (guard) {
          this.mode = "listening";
          this.dispatchEvent(new Event("bargein"));
        }
        this.dispatchEvent(new Event("speechstart"));
      }
      return;
    }
    this.chunks.push(frame);
    if (rms > startT * 0.7) {
      this.below = 0;
      this.speechFrames++;
    } else this.below++;
    const elapsed = performance.now() - this.startedAt;
    if (this.below * 20 >= this.silenceMs || elapsed > this.maxUtteranceMs) {
      const speechMs = this.speechFrames * 20;
      const chunks = this.chunks.slice(0, Math.max(1, this.chunks.length - Math.floor(this.below * 0.6)));
      this.#reset();
      if (speechMs < this.minSpeechMs) return;
      const samples = downsample(chunks, this.rate);
      const durationMs = Math.round((samples.length / TARGET_RATE) * 1000);
      this.dispatchEvent(new CustomEvent("utterance", { detail: { blob: encodeWav(samples, TARGET_RATE), durationMs } }));
    }
  }
}

function downsampleFrame(chunks, frameLen) {
  const frame = new Float32Array(frameLen);
  let o = 0;
  const rest = [];
  for (const c of chunks) {
    if (o >= frameLen) {
      rest.push(c);
      continue;
    }
    const take = Math.min(c.length, frameLen - o);
    frame.set(c.subarray(0, take), o);
    o += take;
    if (take < c.length) rest.push(c.subarray(take));
  }
  return { frame, rest };
}

/** Plays TTS sentence by sentence; the next sentence is fetched while the current one plays. */
export class Speaker extends EventTarget {
  constructor({ context }) {
    super();
    this.context = context;
    this.queue = [];
    this.playing = false;
    this.audio = new Audio();
    this.audio.preload = "auto";
    this.level = 0;
    this.generation = 0;
    this.spoken = [];
  }

  attachAnalyser(ctx) {
    if (this.analyser || !ctx) return;
    try {
      const src = ctx.createMediaElementSource(this.audio);
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 256;
      src.connect(this.analyser);
      this.analyser.connect(ctx.destination);
      this.buf = new Uint8Array(this.analyser.fftSize);
    } catch {
      /* ignore — level animation falls back to a gentle pulse */
    }
  }

  outputLevel() {
    if (!this.analyser || !this.playing) return this.playing ? 0.12 : 0;
    this.analyser.getByteTimeDomainData(this.buf);
    let sum = 0;
    for (const b of this.buf) sum += ((b - 128) / 128) ** 2;
    this.level = this.level * 0.6 + Math.sqrt(sum / this.buf.length) * 0.4;
    return this.level;
  }

  enqueue(text, lang) {
    if (this.disabled) return;
    const t = text.trim();
    if (!t || !/[\p{L}\p{N}]/u.test(t)) return;
    const gen = this.generation;
    const item = { text: t, gen, lang: lang ?? detectScriptLang(t), blob: null };
    this.queue.push(item);
    this.#prefetch();
    this.spoken.push(t);
    if (this.spoken.length > 6) this.spoken.shift();
    if (!this.playing) this.#next();
  }

  /** Credit saver: request audio only for the next sentence in line, never the whole reply up front. */
  #prefetch() {
    const next = this.queue[0];
    if (next && !next.blob) next.blob = this.#fetch(next.text, next.lang);
  }

  async #fetch(text, lang) {
    const res = await api("/api/voice/tts", { method: "POST", body: { text, lang, context: this.context }, raw: true });
    return res.blob();
  }

  async #next() {
    const item = this.queue.shift();
    if (!item) {
      if (this.playing) {
        this.playing = false;
        this.dispatchEvent(new Event("idle"));
      }
      return;
    }
    if (item.gen !== this.generation) return this.#next();
    if (!this.playing) {
      this.playing = true;
      this.dispatchEvent(new Event("start"));
    }
    try {
      if (!item.blob) item.blob = this.#fetch(item.text, item.lang);
      this.#prefetch(); // fetch the following sentence while this one plays
      const blob = await item.blob;
      if (item.gen !== this.generation) return this.#next();
      const url = URL.createObjectURL(blob);
      this.audio.src = url;
      await new Promise((resolve) => {
        const done = () => {
          this.audio.onended = this.audio.onerror = null;
          URL.revokeObjectURL(url);
          resolve();
        };
        this.audio.onended = done;
        this.audio.onerror = done;
        this.stopCurrent = done;
        this.audio.play().catch(done);
      });
    } catch (err) {
      // Stop retrying for the rest of the session if voice isn't configured or the daily voice limit is reached.
      if (err instanceof ApiError && (err.status === 503 || err.status === 402)) this.disabled = true;
      this.dispatchEvent(new CustomEvent("error", { detail: err instanceof ApiError ? err.message : "Voice playback failed." }));
      this.queue = [];
    }
    this.#next();
  }

  get busy() {
    return this.playing || this.queue.length > 0;
  }

  stop() {
    this.generation++;
    this.queue = [];
    try {
      this.audio.pause();
    } catch {
      /* ignore */
    }
    this.stopCurrent?.();
    if (this.playing) {
      this.playing = false;
      this.dispatchEvent(new Event("idle"));
    }
  }

  /** Echo guard: did the microphone just hear our own voice? */
  isEcho(transcript) {
    const words = (t) => new Set(t.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length > 2));
    const heard = words(transcript);
    if (heard.size < 3) return false;
    const said = words(this.spoken.join(" "));
    let hit = 0;
    for (const w of heard) if (said.has(w)) hit++;
    return hit / heard.size > 0.7;
  }
}

/** Splits streamed text into speakable sentences, with an early first chunk for low latency. */
export class SentenceChunker {
  constructor() {
    this.buf = "";
    this.first = true;
  }
  push(text) {
    this.buf += text;
    const out = [];
    for (;;) {
      const m = this.buf.match(/^([\s\S]*?[.!?।؟]["')\]]?)(\s+|$)/);
      const minLen = this.first ? 12 : 30;
      if (m && m[1].trim().length >= minLen && m[2] !== "") {
        out.push(m[1]);
        this.buf = this.buf.slice(m[0].length);
        this.first = false;
        continue;
      }
      if (this.first && this.buf.length > 90) {
        const c = this.buf.slice(0, 90).lastIndexOf(", ");
        if (c > 30) {
          out.push(this.buf.slice(0, c + 1));
          this.buf = this.buf.slice(c + 2);
          this.first = false;
          continue;
        }
      }
      // Very long sentence with no full stop yet: split at a comma or space so speech starts and is never cut mid-word.
      if (this.buf.length > 280) {
        const head = this.buf.slice(0, 280);
        const cut = Math.max(head.lastIndexOf(", "), head.lastIndexOf("، "));
        const at = cut > 80 ? cut + 1 : head.lastIndexOf(" ");
        if (at > 80) {
          out.push(this.buf.slice(0, at));
          this.buf = this.buf.slice(at).trimStart();
          this.first = false;
          continue;
        }
      }
      const nl = this.buf.indexOf("\n");
      if (nl > 8) {
        out.push(this.buf.slice(0, nl));
        this.buf = this.buf.slice(nl + 1);
        continue;
      }
      break;
    }
    return out;
  }
  flush() {
    const r = this.buf;
    this.buf = "";
    return r.trim() ? [r] : [];
  }
}

export async function transcribe(blob, durationMs, context, language = "auto") {
  const form = new FormData();
  form.append("audio", blob, "speech.wav");
  form.append("durationMs", String(durationMs));
  form.append("language", language);
  return api(`/api/voice/stt?context=${context}`, { method: "POST", body: form });
}

/**
 * Orchestrates a hands-free conversation: listen → transcribe → respond (streamed) → speak → listen.
 * `respond({ text, speech, mode, signal, onDelta })` must stream the assistant reply.
 */
export class VoiceLoop extends EventTarget {
  constructor({ context, respond, getPrefs, getFeatures, silenceMs }) {
    super();
    this.context = context;
    this.respond = respond;
    this.getPrefs = getPrefs;
    this.getFeatures = getFeatures;
    this.engine = new VoiceEngine({ silenceMs });
    this.speaker = new Speaker({ context });
    this.state = "idle";
    this.handsFree = false;
    this.voiceOut = true;
    this.lang = null;
    this.idleMs = 120000; // hands-free switches itself off after 2 minutes without speech
    this.engine.addEventListener("utterance", (e) => this.#onUtterance(e.detail));
    this.engine.addEventListener("speechstart", () => {
      this.#armIdle();
      this.#set("hearing");
    });
    this.engine.addEventListener("bargein", () => this.interrupt());
    this.speaker.addEventListener("idle", () => this.#afterSpeaking());
    this.speaker.addEventListener("error", (e) => this.dispatchEvent(new CustomEvent("error", { detail: e.detail })));
  }

  /** Stops listening after a quiet spell so background noise can't keep triggering paid transcription. */
  #armIdle() {
    clearTimeout(this.idleTimer);
    if (!this.handsFree) return;
    this.idleTimer = setTimeout(() => {
      if (this.handsFree && this.state === "listening") {
        this.stopHandsFree();
        this.dispatchEvent(new CustomEvent("notice", { detail: "Microphone turned off after 2 minutes of silence to save credits. Tap the mic to continue." }));
      }
    }, this.idleMs);
  }

  #set(state, sub = "") {
    this.state = state;
    this.dispatchEvent(new CustomEvent("state", { detail: { state, sub } }));
  }

  async startHandsFree() {
    await this.engine.open();
    this.speaker.attachAnalyser(this.engine.ctx);
    this.engine.bargeIn = this.getPrefs().bargeIn !== false;
    this.handsFree = true;
    this.#armIdle();
    if (this.state === "idle") {
      this.engine.listen();
      this.#set("listening");
    }
  }

  stopHandsFree() {
    clearTimeout(this.idleTimer);
    this.handsFree = false;
    this.interrupt();
    this.engine.close();
    this.#set("idle");
  }

  setMicMuted(m) {
    this.engine.setMuted(m);
    if (!m && this.handsFree && this.state === "idle") {
      this.engine.listen();
      this.#set("listening");
    }
  }

  setVoiceOut(on) {
    this.voiceOut = on;
    if (!on) this.speaker.stop();
  }

  interrupt() {
    this.abort?.abort();
    this.abort = null;
    this.speaker.stop();
  }

  async #onUtterance({ blob, durationMs }) {
    if (this.busyTranscribing) return;
    this.busyTranscribing = true;
    this.engine.pause();
    this.#set("transcribing", "Understanding what you said…");
    try {
      if (durationMs < 700) {
        // Too short to be a real sentence — skip the paid transcription.
        this.#resume();
        return;
      }
      const stt = await transcribe(blob, durationMs, this.context, this.getPrefs().language ?? "auto");
      if (!stt.text || this.speaker.isEcho(stt.text)) {
        this.#resume();
        return;
      }
      this.lang = stt.language;
      this.dispatchEvent(new CustomEvent("heard", { detail: stt }));
      await this.send(stt.text, { mode: "voice", speech: { words: stt.words, durationMs: stt.durationMs, language: stt.language } });
    } catch (err) {
      this.dispatchEvent(new CustomEvent("error", { detail: err.message }));
      this.#resume();
    } finally {
      this.busyTranscribing = false;
    }
  }

  /** Sends text (typed or transcribed) and plays the streamed reply. */
  async send(text, { mode = "text", speech = null, silent = false } = {}) {
    this.interrupt();
    const ctrl = new AbortController();
    this.abort = ctrl;
    const chunker = new SentenceChunker();
    // Talk → Neura talks back; type → Neura answers in text. The speaker button mutes voice replies.
    const speak = this.voiceOut && mode === "voice";
    const baseMax = Number(this.getFeatures?.().maxSpokenPerReply) || 600;
    let maxChars = baseMax;
    let spokenChars = 0;
    let capped = false;
    const say = (sentence) => {
      if (capped) return;
      // Malayalam, Tamil, Hindi and Arabic need more characters than English for the same sentence.
      if (spokenChars === 0 && /[\u0600-\u06FF\u0900-\u097F\u0B80-\u0BFF\u0D00-\u0D7F]/.test(sentence)) maxChars = Math.round(baseMax * 1.6);
      if (spokenChars + sentence.length > maxChars && spokenChars > 0) {
        capped = true;
        this.dispatchEvent(new CustomEvent("notice", { detail: "The rest of this reply is in the transcript (voice is kept short to save credits)." }));
        return;
      }
      spokenChars += sentence.length;
      this.speaker.enqueue(sentence, this.lang && this.lang !== "en" ? this.lang : undefined);
    };
    if (this.handsFree) this.engine.guard();
    this.#set("thinking", "Thinking…");
    let started = false;
    try {
      await this.respond({
        text,
        mode,
        speech,
        silent,
        signal: ctrl.signal,
        onDelta: (t) => {
          if (ctrl.signal.aborted) return;
          if (!started) {
            started = true;
            this.#set(speak ? "speaking" : "replying");
          }
          if (speak) for (const sentence of chunker.push(t)) say(sentence);
        },
      });
      if (speak && !ctrl.signal.aborted) for (const sentence of chunker.flush()) say(sentence);
    } catch (err) {
      if (err.name !== "AbortError") this.dispatchEvent(new CustomEvent("error", { detail: err.message }));
    }
    if (this.abort === ctrl) this.abort = null;
    if (!this.speaker.busy) this.#afterSpeaking();
  }

  #afterSpeaking() {
    if (this.state === "hearing" || this.busyTranscribing || this.abort) return;
    this.#resume();
  }

  #resume() {
    if (this.handsFree && this.getPrefs().autoListen !== false) {
      this.#armIdle();
      this.engine.listen();
      this.#set("listening");
    } else {
      if (this.engine.ready) this.engine.pause();
      this.#set("idle");
    }
  }

  inputLevel() {
    return this.engine.level;
  }
  outputLevel() {
    return this.speaker.outputLevel();
  }
}
