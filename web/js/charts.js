// Small, dependency-free SVG charts: line (with crosshair tooltip), radar, bars and sparkline.
// Gaps (null values) are shown as gaps, never interpolated, so the charts only show real results.
import { h, s, fmtDate } from "./ui.js";

const PAD = { l: 34, r: 14, t: 12, b: 26 };

/** series: [{ key, label, values:[number|null], dash?, color? }], labels: string[] (x categories, e.g. dates) */
export function lineChart({ labels, series, height = 220, width = 640, yMin = 0, yMax = 100, formatX = (l) => fmtDate(l, { day: "numeric", month: "short" }), unit = "" }) {
  const W = width;
  const H = height;
  const wrap = h("div", { class: "chart" });
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const n = labels.length;
  const x = (i) => PAD.l + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw);
  const y = (v) => PAD.t + ih - ((v - yMin) / (yMax - yMin)) * ih;
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": series.map((se) => se.label).join(", ") + " over time" });
  const grid = s("g", { class: "grid" });
  const axis = s("g", { class: "axis" });
  for (const v of [yMin, (yMin + yMax) / 2, yMax]) {
    grid.append(s("line", { x1: PAD.l, x2: W - PAD.r, y1: y(v), y2: y(v) }));
    axis.append(s("text", { x: PAD.l - 8, y: y(v) + 4, "text-anchor": "end" }, String(Math.round(v))));
  }
  const ticks = Math.min(n, 6);
  for (let k = 0; k < ticks; k++) {
    const i = ticks === 1 ? 0 : Math.round((k / (ticks - 1)) * (n - 1));
    axis.append(s("text", { x: x(i), y: H - 6, "text-anchor": k === 0 ? "start" : k === ticks - 1 ? "end" : "middle" }, formatX(labels[i])));
  }
  svg.append(grid, axis);
  for (const se of series) {
    const color = se.color ?? "var(--series-1)";
    let d = "";
    let pen = false;
    se.values.forEach((v, i) => {
      if (v == null) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    if (d) svg.append(s("path", { d, fill: "none", stroke: color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round", "stroke-dasharray": se.dash ? "5 4" : null }));
    se.values.forEach((v, i) => {
      if (v == null) return;
      const lonely = (se.values[i - 1] == null) && (se.values[i + 1] == null);
      if (lonely || n <= 12) svg.append(s("circle", { cx: x(i), cy: y(v), r: 4, fill: color, stroke: "var(--panel)", "stroke-width": 2 }));
    });
  }
  // crosshair + tooltip
  const cross = s("line", { y1: PAD.t, y2: PAD.t + ih, stroke: "var(--text-3)", "stroke-width": 1, opacity: 0 });
  svg.append(cross);
  const tip = h("div", { class: "tip", hidden: true });
  const hit = s("rect", { x: PAD.l, y: PAD.t, width: iw, height: ih, fill: "transparent", tabindex: 0 });
  const show = (i) => {
    cross.setAttribute("x1", x(i));
    cross.setAttribute("x2", x(i));
    cross.setAttribute("opacity", 0.6);
    tip.replaceChildren(h("div", { class: "tiny" }, formatX(labels[i])), ...series.map((se) => h("div", {}, h("b", {}, se.values[i] == null ? "—" : `${Math.round(se.values[i] * 10) / 10}${unit}`), " ", se.label)));
    tip.hidden = false;
    const px = (x(i) / W) * wrap.clientWidth;
    tip.style.left = `${Math.min(wrap.clientWidth - 150, Math.max(0, px + 10))}px`;
    tip.style.top = "6px";
  };
  const nearest = (clientX) => {
    const r = svg.getBoundingClientRect();
    const sx = ((clientX - r.left) / r.width) * W;
    return Math.max(0, Math.min(n - 1, Math.round(((sx - PAD.l) / iw) * (n - 1))));
  };
  hit.addEventListener("pointermove", (e) => n && show(nearest(e.clientX)));
  hit.addEventListener("pointerleave", () => {
    tip.hidden = true;
    cross.setAttribute("opacity", 0);
  });
  let focusIdx = n - 1;
  hit.addEventListener("focus", () => n && show(focusIdx));
  hit.addEventListener("blur", () => (tip.hidden = true));
  hit.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") focusIdx = Math.max(0, focusIdx - 1);
    else if (e.key === "ArrowRight") focusIdx = Math.min(n - 1, focusIdx + 1);
    else return;
    e.preventDefault();
    show(focusIdx);
  });
  svg.append(hit);
  wrap.append(svg, tip);
  if (series.length > 1) {
    wrap.append(h("div", { class: "legend" }, series.map((se) => h("span", {}, h("i", { class: se.dash ? "dash" : "", style: se.dash ? {} : { background: se.color ?? "var(--series-1)" } }), se.label))));
  }
  return wrap;
}

/** Radar: axes [{key,label}], series [{label, values:{key:number|null}, dash?}] */
export function radarChart({ axes, series, size = 340 }) {
  const wrap = h("div", { class: "chart" });
  const C = size / 2;
  const R = size * 0.34;
  const svg = s("svg", { viewBox: `0 0 ${size} ${size}`, role: "img", "aria-label": "Skill distribution" });
  const ang = (i) => -Math.PI / 2 + (i / axes.length) * Math.PI * 2;
  const pt = (i, v) => [C + Math.cos(ang(i)) * R * (v / 100), C + Math.sin(ang(i)) * R * (v / 100)];
  for (const ring of [25, 50, 75, 100]) {
    svg.append(s("polygon", { points: axes.map((_, i) => pt(i, ring).join(",")).join(" "), fill: "none", stroke: "var(--line-soft)" }));
  }
  axes.forEach((a, i) => {
    const [x2, y2] = pt(i, 100);
    svg.append(s("line", { x1: C, y1: C, x2, y2, stroke: "var(--line-soft)" }));
    const [lx, ly] = pt(i, 122);
    svg.append(s("text", { x: lx, y: ly + 4, "text-anchor": Math.abs(lx - C) < 8 ? "middle" : lx > C ? "start" : "end", fill: "var(--text-2)", "font-size": 10.5 }, a.short ?? a.label));
  });
  for (const se of series) {
    const pts = axes.map((a, i) => (se.values[a.key] == null ? null : pt(i, se.values[a.key])));
    const valid = pts.filter(Boolean);
    if (valid.length >= 3) {
      svg.append(s("polygon", { points: valid.map((p) => p.join(",")).join(" "), fill: se.dash ? "none" : "color-mix(in srgb, var(--series-1) 18%, transparent)", stroke: se.dash ? "var(--series-base)" : "var(--series-1)", "stroke-width": 2, "stroke-dasharray": se.dash ? "5 4" : null }));
    }
    for (const p of valid) svg.append(s("circle", { cx: p[0], cy: p[1], r: 3.5, fill: se.dash ? "var(--series-base)" : "var(--series-1)" }));
  }
  wrap.append(svg, h("div", { class: "legend" }, series.map((se) => h("span", {}, h("i", { class: se.dash ? "dash" : "", style: se.dash ? {} : { background: "var(--series-1)" } }), se.label))));
  return wrap;
}

/** Vertical bars: items [{label, value}] */
export function barChart({ items, height = 180, unit = "", formatX = (l) => fmtDate(l, { day: "numeric", month: "short" }) }) {
  const W = 640;
  const H = height;
  const wrap = h("div", { class: "chart" });
  const rawMax = Math.max(...items.map((i) => i.value), 0);
  const step = rawMax <= 2 ? 0.5 : rawMax <= 10 ? 2 : rawMax <= 50 ? 10 : 10 ** Math.floor(Math.log10(rawMax));
  const max = Math.max(step * 2, Math.ceil(rawMax / step) * step);
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const bw = Math.max(4, Math.min(28, iw / Math.max(1, items.length) - 3));
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Practice activity" });
  const axis = s("g", { class: "axis" });
  const grid = s("g", { class: "grid" });
  for (const v of [0, max / 2, max]) {
    const yy = PAD.t + ih - (v / max) * ih;
    grid.append(s("line", { x1: PAD.l, x2: W - PAD.r, y1: yy, y2: yy }));
    axis.append(s("text", { x: PAD.l - 8, y: yy + 4, "text-anchor": "end" }, String(Math.round(v * 10) / 10)));
  }
  svg.append(grid, axis);
  const tip = h("div", { class: "tip", hidden: true });
  items.forEach((it, i) => {
    const cx = PAD.l + ((i + 0.5) / items.length) * iw;
    const bh = (it.value / max) * ih;
    const r = Math.min(4, bw / 2, bh);
    const x0 = cx - bw / 2;
    const y0 = PAD.t + ih - bh;
    const path = bh > 0 ? `M${x0},${PAD.t + ih}V${y0 + r}Q${x0},${y0} ${x0 + r},${y0}H${x0 + bw - r}Q${x0 + bw},${y0} ${x0 + bw},${y0 + r}V${PAD.t + ih}Z` : "";
    const bar = s("path", { d: path, fill: "var(--series-1)" });
    const target = s("rect", { x: cx - Math.max(bw, 14) / 2, y: PAD.t, width: Math.max(bw, 14), height: ih, fill: "transparent", tabindex: 0 });
    const show = () => {
      tip.replaceChildren(h("div", { class: "tiny" }, formatX(it.label)), h("b", {}, `${Math.round(it.value * 10) / 10}${unit}`));
      tip.hidden = false;
      tip.style.left = `${Math.min(wrap.clientWidth - 110, Math.max(0, (cx / W) * wrap.clientWidth - 20))}px`;
      tip.style.top = "4px";
    };
    target.addEventListener("pointerenter", show);
    target.addEventListener("focus", show);
    target.addEventListener("pointerleave", () => (tip.hidden = true));
    target.addEventListener("blur", () => (tip.hidden = true));
    svg.append(bar, target);
  });
  const ticks = Math.min(items.length, 6);
  for (let k = 0; k < ticks; k++) {
    const i = ticks === 1 ? 0 : Math.round((k / (ticks - 1)) * (items.length - 1));
    const cx = PAD.l + ((i + 0.5) / items.length) * iw;
    axis.append(s("text", { x: cx, y: H - 6, "text-anchor": "middle" }, formatX(items[i].label)));
  }
  wrap.append(svg, tip);
  return wrap;
}

export function sparkline(values, { height = 56 } = {}) {
  const W = 200;
  const pts = values.map((v, i) => [values.length <= 1 ? W / 2 : (i / (values.length - 1)) * W, v]);
  const vals = values.filter((v) => v != null);
  const min = Math.min(...vals, 100);
  const max = Math.max(...vals, 0);
  const lo = Math.max(0, min - 5);
  const hi = Math.min(100, max + 5);
  const y = (v) => height - 4 - ((v - lo) / Math.max(1, hi - lo)) * (height - 8);
  let d = "";
  let pen = false;
  for (const [x, v] of pts) {
    if (v == null) {
      pen = false;
      continue;
    }
    d += `${pen ? "L" : "M"}${x.toFixed(1)},${y(v).toFixed(1)}`;
    pen = true;
  }
  const last = pts.filter((p) => p[1] != null).at(-1);
  return s(
    "svg",
    { viewBox: `-4 0 ${W + 8} ${height}`, class: "spark", preserveAspectRatio: "none", "aria-hidden": "true" },
    s("path", { d, fill: "none", stroke: "var(--series-1)", "stroke-width": 2, "vector-effect": "non-scaling-stroke" }),
    last ? s("circle", { cx: last[0], cy: y(last[1]), r: 3.5, fill: "var(--series-1)" }) : null,
  );
}
