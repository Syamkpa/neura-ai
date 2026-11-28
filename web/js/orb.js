// The Neura orb: a living sphere of filaments that reacts to real audio levels and conversation state.
// listening → breathes with the microphone level · thinking → slow orbiting shimmer ·
// speaking → pulses with the voice output · idle → calm.

export class Orb {
  constructor(canvas, { hueA = "#6b93ff", hueB = "#ae84ff", getLevel = () => 0 } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.hueA = hueA;
    this.hueB = hueB;
    this.getLevel = getLevel;
    this.state = "idle";
    this.t = 0;
    this.energy = 0;
    this.reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.running = true;
    this.resize = this.resize.bind(this);
    this.resize();
    addEventListener("resize", this.resize);
    this.frame = this.frame.bind(this);
    requestAnimationFrame(this.frame);
  }

  setColors(a, b) {
    this.hueA = a;
    this.hueB = b;
  }

  setState(s) {
    this.state = s;
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2, devicePixelRatio || 1);
    this.w = Math.max(50, r.width);
    this.h = Math.max(50, r.height);
    this.canvas.width = this.w * dpr;
    this.canvas.height = this.h * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  destroy() {
    this.running = false;
    removeEventListener("resize", this.resize);
  }

  frame() {
    if (!this.running) return;
    if (!this.canvas.isConnected) return this.destroy();
    this.t += this.reduced ? 0.004 : 0.016;
    const raw = Math.min(1, (this.getLevel() || 0) * 9);
    const target = this.state === "listening" || this.state === "hearing" || this.state === "speaking" ? raw : this.state === "thinking" || this.state === "transcribing" ? 0.25 : 0.06;
    this.energy += (target - this.energy) * 0.18;
    this.draw();
    requestAnimationFrame(this.frame);
  }

  draw() {
    const { ctx, w, h, t } = this;
    const cx = w / 2;
    const cy = h / 2;
    const R = Math.min(w, h) * 0.3;
    ctx.clearRect(0, 0, w, h);

    // halo
    const halo = ctx.createRadialGradient(cx, cy, R * 0.4, cx, cy, Math.min(R * (1.9 + this.energy * 0.6), Math.min(w, h) / 2));
    halo.addColorStop(0, hexA(this.hueA, 0.32 + this.energy * 0.25));
    halo.addColorStop(0.5, hexA(this.hueB, 0.12));
    halo.addColorStop(1, hexA(this.hueB, 0));
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, w, h);

    // core
    const pulse = 1 + this.energy * 0.12 + Math.sin(t * 1.6) * 0.012;
    const core = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.35, R * 0.05, cx, cy, R * pulse);
    core.addColorStop(0, "rgba(255,255,255,0.95)");
    core.addColorStop(0.25, hexA(this.hueA, 0.95));
    core.addColorStop(0.8, hexA(this.hueB, 0.9));
    core.addColorStop(1, hexA(this.hueB, 0.0));
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(cx, cy, R * pulse, 0, Math.PI * 2);
    ctx.fill();

    // filaments: rings of points displaced by layered sines (cheap pseudo-noise)
    const rings = 7;
    const spin = this.state === "thinking" || this.state === "transcribing" ? 0.9 : 0.25;
    ctx.lineWidth = 1.2;
    for (let k = 0; k < rings; k++) {
      const phase = (k / rings) * Math.PI * 2;
      ctx.beginPath();
      const steps = 90;
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const wobble =
          Math.sin(a * 3 + t * (1.2 + k * 0.1) + phase) * 0.05 +
          Math.sin(a * 5 - t * 1.7 + phase * 2) * 0.03 * (1 + this.energy * 3) +
          Math.sin(a * 2 + t * spin * 2) * 0.02;
        const rr = R * (1.08 + k * 0.045 + wobble * (0.6 + this.energy * 2.2));
        const tilt = Math.sin(t * spin + phase) * 0.35;
        const x = cx + Math.cos(a + t * spin * 0.3) * rr;
        const y = cy + Math.sin(a + t * spin * 0.3) * rr * (0.82 + tilt * 0.2);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = hexA(k % 2 ? this.hueA : this.hueB, 0.16 + this.energy * 0.35 - k * 0.012);
      ctx.stroke();
    }
  }
}

function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
}

export function stateLabel(state, context) {
  return (
    {
      idle: context === "coach" ? "Ready when you are" : "Tap the microphone to talk",
      listening: "Listening",
      hearing: "Hearing you",
      transcribing: "Understanding",
      thinking: "Thinking",
      speaking: context === "coach" ? "Coach is speaking" : "Neura is speaking",
      replying: "Replying",
    }[state] ?? state
  );
}
