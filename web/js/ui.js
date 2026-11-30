// DOM helpers. All user and model text goes through textContent (never innerHTML) to prevent XSS.

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, String(v));
  }
  append(el, children);
  return el;
}

export function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function clear(el) {
  while (el.firstChild) el.firstChild.remove();
  return el;
}

const SVG_NS = "http://www.w3.org/2000/svg";
export function s(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, String(v));
  for (const c of children.flat()) if (c != null) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}

/** Icons: small stroke set (24px grid). */
const ICONS = {
  home: "M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  companion: "M12 3a9 9 0 1 0 9 9M12 7a5 5 0 1 0 5 5M12 11a1 1 0 1 0 1 1",
  coach: "M4 19V9M10 19V5M16 19v-7M22 19H2",
  history: "M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 3",
  progress: "M3 17l6-6 4 4 8-8M15 7h6v6",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  user: "M20 21a8 8 0 1 0-16 0M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z",
  logout: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
  mic: "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM19 11a7 7 0 0 1-14 0M12 18v3",
  micOff: "M3 3l18 18M9 9v3a3 3 0 0 0 5.1 2.1M15 9.3V6a3 3 0 0 0-5.7-1.3M19 11a7 7 0 0 1-1.2 3.9M5 11a7 7 0 0 0 10.5 6M12 18v3",
  speaker: "M11 5L6 9H3v6h3l5 4zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13",
  speakerOff: "M11 5L6 9H3v6h3l5 4zM22 9l-6 6M16 9l6 6",
  send: "M22 2L11 13M22 2l-7 20-4-9-9-4z",
  stop: "M6 6h12v12H6z",
  plus: "M12 5v14M5 12h14",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  close: "M18 6L6 18M6 6l12 12",
  pause: "M8 5v14M16 5v14",
  next: "M5 4l10 8-10 8zM19 5v14",
  check: "M20 6L9 17l-5-5",
  repeat: "M17 2l4 4-4 4M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3",
  download: "M12 3v12M7 10l5 5 5-5M5 21h14",
  trash: "M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6",
  edit: "M12 20h9M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4z",
  more: "M4 6h16M4 12h16M4 18h10",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01",
  install: "M12 3v11M7 9l5 5 5-5M5 21h14M5 17v4M19 17v4",
  print: "M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z",
  menu: "M4 6h16M4 12h16M4 18h16",
  collapse: "M11 17l-5-5 5-5M18 17l-5-5 5-5",
  expandSide: "M13 17l5-5-5-5M6 17l5-5-5-5",
  expand: "M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7",
  shrink: "M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7",
  copy: "M9 9h11v11H9zM5 15H4V4h11v1",
  share: "M18 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8.6 13.5l6.8 4M15.4 6.5l-6.8 4",
  sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
  moon: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z",
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3",
  wave: "M3 10v4M7 7v10M11 4v16M15 8v8M19 6v12M23 10v4",
  arrowRight: "M5 12h14M13 6l6 6-6 6",
  arrowDown: "M12 5v14M6 13l6 6 6-6",
  chat: "M21 12a8 8 0 0 1-11.8 7L3 21l2-6.2A8 8 0 1 1 21 12zM8 12h.01M12 12h.01M16 12h.01",
  bars: "M5 20v-6M12 20V9M19 20V4",
  sparkle: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z",
  calendar: "M4 5h16v16H4zM4 10h16M9 3v4M15 3v4",
  cap: "M2 9l10-5 10 5-10 5zM6 11v5c3 2.5 9 2.5 12 0v-5M22 9v5",
  target: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 12h.01",
  briefcase: "M3 7h18v13H3zM8 7V4h8v3M3 13h18",
  chevronDown: "M6 9l6 6 6-6",
  lock: "M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4",
};

export function icon(name, label) {
  return s(
    "svg",
    { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": label ? null : "true", role: label ? "img" : null, "aria-label": label ?? null },
    s("path", { d: ICONS[name] ?? "" }),
  );
}

let toastTimer;
export function toast(message, kind = "") {
  document.querySelector(".toast")?.remove();
  const t = h("div", { class: `toast ${kind}`, role: kind === "bad" ? "alert" : "status" }, message);
  document.body.append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), kind === "bad" ? 7000 : 3500);
}

export function fmtDate(iso, opts = { day: "numeric", month: "short", year: "numeric" }) {
  if (!iso) return "";
  const t = String(iso).includes("T") ? iso : String(iso).replace(" ", "T") + (String(iso).length > 10 ? "Z" : "");
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleDateString(undefined, opts);
}

export function fmtTime(iso) {
  const d = iso == null ? new Date() : iso instanceof Date ? iso : new Date(String(iso).includes("T") ? iso : String(iso).replace(" ", "T") + "Z");
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export function fmtDateTime(iso) {
  return fmtDate(iso, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function fmtNum(n, digits = 0) {
  if (n == null || Number.isNaN(n)) return "—";
  return Number(n).toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

export function fmtMoney(n) {
  if (n == null) return "—";
  return `$${Number(n).toFixed(n < 1 ? 3 : 2)}`;
}

/**
 * Small, safe Markdown → DOM (no innerHTML): headings, - / 1. lists, **bold**, *italic*, `code`, ``` code blocks ```,
 * | tables |, > quotes, [links](https://…), paragraphs, plus Neura's own markers:
 * ⟦c:host|url,…⟧ = small source tag, ⟦ask:question⟧ = "Want to know more?" card.
 */
export function renderRich(text) {
  let src = String(text ?? "").replace(/\r/g, "");
  const open = src.lastIndexOf("⟦");
  if (open > src.lastIndexOf("⟧")) src = src.slice(0, open); // half-streamed marker: wait for the rest
  const frag = document.createDocumentFragment();
  let list = null;
  let para = null;
  let asks = null;
  let code = null; // { lang, lines }
  let table = null;
  let quote = null;
  const endBlocks = () => {
    list = null;
    para = null;
    table = null;
    quote = null;
  };
  const lines = src.split("\n");
  for (let n = 0; n < lines.length; n++) {
    const raw = lines[n];
    const line = raw.trimEnd();
    const fence = line.match(/^\s*```\s*([\w+#.-]*)\s*$/);
    if (code) {
      if (fence) {
        frag.append(codeBlock(code.lang, code.lines.join("\n")));
        code = null;
      } else code.lines.push(raw);
      continue;
    }
    if (fence) {
      endBlocks();
      asks = null;
      code = { lang: fence[1], lines: [] };
      continue;
    }
    const ask = line.trim().match(/^⟦ask:([^⟧]+)⟧$/);
    if (ask) {
      endBlocks();
      if (!asks) frag.append((asks = h("div", { class: "asks" })));
      asks.append(h("button", { type: "button", class: "ask-card", "data-ask": ask[1].trim() }, ask[1].trim()));
      continue;
    }
    if (!line.trim()) {
      endBlocks();
      continue;
    }
    asks = null;
    // Tables: | a | b | (an optional |---|---| row after the first makes it a header)
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const cells = line.trim().slice(1, -1).split("|").map((c) => c.trim());
      if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue;
      if (!table) {
        para = list = quote = null;
        const head = /^\s*\|(\s*:?-{2,}:?\s*\|)+\s*$/.test(lines[n + 1] ?? "");
        table = { el: h("table", { class: "md-table" }), body: null };
        frag.append(h("div", { class: "md-table-wrap" }, table.el));
        if (head) {
          table.el.append(h("thead", {}, h("tr", {}, cells.map((c) => inline(h("th"), c)))));
          continue;
        }
      }
      if (!table.body) table.el.append((table.body = h("tbody")));
      table.body.append(h("tr", {}, cells.map((c) => inline(h("td"), c))));
      continue;
    }
    table = null;
    if (/^\s*(?:-\s*){3,}$|^\s*(?:\*\s*){3,}$|^\s*(?:_\s*){3,}$/.test(line)) {
      endBlocks();
      frag.append(h("hr"));
      continue;
    }
    const q = line.match(/^\s*>\s?(.*)$/);
    if (q) {
      para = list = null;
      if (!quote) frag.append((quote = h("blockquote", { dir: "auto" })));
      else quote.append(h("br"));
      inline(quote, q[1]);
      continue;
    }
    quote = null;
    const heading = line.match(/^\s*(#{1,4})\s+(.*)$/);
    if (heading) {
      endBlocks();
      frag.append(inline(h(heading[1].length <= 3 ? "h3" : "h4", { class: "rich-h", dir: "auto" }), heading[2].replace(/\*\*/g, "")));
      continue;
    }
    const item = line.match(/^\s*([-*•○]|\d+[.)])\s+(.*)$/);
    if (item) {
      para = null;
      const ordered = /\d/.test(item[1]);
      if (!list || (list.tagName === "OL") !== ordered) {
        frag.append((list = h(ordered ? "ol" : "ul")));
        if (ordered && parseInt(item[1], 10) > 1) {
          list.setAttribute("start", String(parseInt(item[1], 10)));
          list.style.counterReset = `n ${parseInt(item[1], 10) - 1}`;
        }
      }
      list.append(inline(h("li", { dir: "auto" }), item[2]));
      continue;
    }
    list = null;
    if (para) para.append(h("br"));
    else frag.append((para = h("p", { dir: "auto" })));
    inline(para, line);
  }
  if (code) frag.append(codeBlock(code.lang, code.lines.join("\n"))); // still streaming
  return frag;
}

/** Plain text for speaking, copying and sharing: no markers, no Markdown symbols. */
export function plainText(text) {
  return String(text ?? "")
    .replace(/⟦c:[^⟧]*⟧/g, "")
    .replace(/⟦ask:([^⟧]*)⟧/g, "$1")
    .replace(/```[\w+#.-]*\n?/g, "")
    .replace(/^\s*#{1,4}\s+/gm, "")
    .replace(/^\s*\|?(\s*:?-{2,}:?\s*\|)+\s*$/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, "$1")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const KEYWORDS = new Set(
  "abstract async await break case catch class const continue def default del do elif else enum except export extends false finally fn for from func function if import in interface is lambda let match new nil None not null or pass private public raise return self static struct super switch this throw true True False try type typeof undefined var void while with yield and as".split(" "),
);

/** Code block with a tiny, safe highlighter (comments, strings, numbers, common keywords) and a copy button. */
function codeBlock(lang, text) {
  const codeEl = h("code", { class: lang ? `lang-${lang}` : null });
  const hashComments = /^(py|python|sh|bash|shell|zsh|rb|ruby|r|yaml|yml|toml|ps1|powershell)$/i.test(lang);
  const re = hashComments
    ? /(#[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b)/g
    : /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b)/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) codeEl.append(text.slice(last, m.index));
    const t = m[0];
    let cls = null;
    if (t.startsWith("//") || t.startsWith("/*") || t.startsWith("#")) cls = "tk-c";
    else if (/^["'`]/.test(t)) cls = "tk-s";
    else if (/^\d/.test(t)) cls = "tk-n";
    else if (KEYWORDS.has(t)) cls = "tk-k";
    codeEl.append(cls ? h("span", { class: cls }, t) : t);
    last = m.index + t.length;
  }
  if (last < text.length) codeEl.append(text.slice(last));
  const copyBtn = h("button", { type: "button", class: "code-copy", "aria-label": "Copy code", onclick: () => {
    navigator.clipboard?.writeText(text).then(() => toast("Code copied"), () => toast("Couldn't copy", "bad"));
  } }, icon("copy"), h("span", {}, "Copy"));
  return h("div", { class: "code-block" }, h("div", { class: "code-head" }, h("span", {}, lang || "code"), copyBtn), h("pre", { dir: "ltr" }, codeEl));
}

function citeTag(body) {
  const items = body.split(",").map((p) => {
    const [host, url] = p.split("|").map((x) => {
      try {
        return decodeURIComponent(x ?? "");
      } catch {
        return "";
      }
    });
    return { host, url };
  }).filter((x) => x.host && /^https?:\/\//.test(x.url));
  if (!items.length) return null;
  return h("a", { class: "cite", href: items[0].url, target: "_blank", rel: "noopener noreferrer", title: items.map((i) => i.host).join(", ") }, items[0].host + (items.length > 1 ? ` +${items.length - 1}` : ""));
}

function inline(el, text) {
  const parts = String(text).split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\)|(?<![\w*])\*[^*\s][^*]*\*(?![\w*])|⟦c:[^⟧]*⟧|⟦ask:[^⟧]*⟧)/g);
  for (const part of parts) {
    if (!part) continue;
    if (/^\*\*[^*]+\*\*$/.test(part)) el.append(inline(h("strong"), part.slice(2, -2)));
    else if (/^`[^`]+`$/.test(part)) el.append(h("code", { class: "inline-code" }, part.slice(1, -1)));
    else if (/^\[[^\]]+\]\(https?:/.test(part)) {
      const m = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
      el.append(m ? h("a", { href: m[2], target: "_blank", rel: "noopener noreferrer" }, m[1]) : part);
    } else if (/^\*[^*\s][^*]*\*$/.test(part)) el.append(h("em", {}, part.slice(1, -1)));
    else if (part.startsWith("⟦c:")) {
      const tag = citeTag(part.slice(3, -1));
      if (tag) el.append(" ", tag);
    } else if (part.startsWith("⟦ask:")) el.append(part.slice(5, -1));
    else el.append(part);
  }
  return el;
}

export function detectScriptLang(text) {
  const t = String(text);
  if (/[ഀ-ൿ]/.test(t)) return "ml";
  if (/[஀-௿]/.test(t)) return "ta";
  if (/[ऀ-ॿ]/.test(t)) return "hi";
  if (/[؀-ۿ]/.test(t)) return "ar";
  return "en";
}

export function confirmDialog(message) {
  return window.confirm(message);
}

export function download(filename, content, type = "application/json") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = h("a", { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export const SKILL_ORDER = ["fluency", "grammar", "vocabulary", "pronunciation", "clarity", "sentence_formation", "confidence", "pace", "organization", "effectiveness"];
export const SKILL_LABELS = {
  fluency: "Fluency",
  grammar: "Grammar",
  vocabulary: "Vocabulary",
  pronunciation: "Pronunciation",
  clarity: "Speaking clarity",
  sentence_formation: "Sentence formation",
  confidence: "Confidence indicators",
  pace: "Speaking pace",
  organization: "Organisation of thoughts",
  effectiveness: "Overall effectiveness",
};
