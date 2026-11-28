import { api } from "../api.js";
import { h, fmtNum, fmtDate, download, SKILL_LABELS, clear } from "../ui.js";
import { lineChart, radarChart, barChart } from "../charts.js";

const RANGES = [
  ["today", "Today"],
  ["7", "Last 7 days"],
  ["30", "Last 30 days"],
  ["90", "Last 90 days"],
  ["all", "All time"],
  ["custom", "Custom"],
];

const SHORT = { fluency: "Fluency", grammar: "Grammar", vocabulary: "Vocabulary", pronunciation: "Pronunciation", clarity: "Clarity", sentence_formation: "Sentences", confidence: "Confidence", pace: "Pace", organization: "Organisation", effectiveness: "Effectiveness" };
const TREND_SKILLS = ["grammar", "pronunciation", "fluency", "vocabulary", "confidence", "clarity", "sentence_formation", "pace"];

function localDay(offsetDays = 0) {
  const d = new Date(Date.now() - offsetDays * 86400000);
  return d.toISOString().slice(0, 10);
}

function delta(v) {
  if (v == null) return h("span", { class: "muted" }, "—");
  const cls = v > 0 ? "up" : v < 0 ? "down" : "muted";
  return h("span", { class: cls }, `${v > 0 ? "+" : ""}${fmtNum(v, 1)}`);
}

export async function render() {
  const body = h("div", { class: "stack" });
  const fromIn = h("input", { type: "date", "aria-label": "From" });
  const toIn = h("input", { type: "date", "aria-label": "To" });
  const custom = h("div", { class: "row", hidden: true }, fromIn, toIn, h("button", { class: "btn small", onclick: () => load("custom") }, "Apply"));
  let current = "30";
  let lastData = null;

  const seg = h(
    "div",
    { class: "seg", role: "group", "aria-label": "Date range" },
    RANGES.map(([k, label]) => h("button", { "aria-pressed": String(k === current), onclick: (e) => {
      for (const b of seg.children) b.setAttribute("aria-pressed", String(b === e.target));
      custom.hidden = k !== "custom";
      if (k !== "custom") load(k);
    } }, label)),
  );

  async function load(k) {
    current = k;
    let q = "";
    if (k === "today") q = `?from=${localDay(0)}`;
    else if (k === "7" || k === "30" || k === "90") q = `?from=${localDay(Number(k) - 1)}`;
    else if (k === "custom" && fromIn.value) q = `?from=${fromIn.value}${toIn.value ? `&to=${toIn.value}` : ""}`;
    clear(body).append(h("div", { class: "empty" }, h("span", { class: "spinner" })));
    const d = await api(`/api/coach/progress${q}`);
    lastData = d;
    clear(body).append(...view(d));
  }

  const exportCsv = () => {
    if (!lastData) return;
    const keys = Object.keys(SKILL_LABELS);
    const rows = [["date", "type", "overall", ...keys].join(",")];
    for (const a of lastData.assessments) rows.push([a.day, a.kind, a.overall ?? "", ...keys.map((k) => a.skills[k] ?? "")].join(","));
    download("neura-coach-progress.csv", rows.join("\n"), "text/csv");
  };

  const content = h(
    "div",
    { class: "coach-mode" },
    h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "My progress"), h("p", {}, "Every number here comes from your actual assessments. Ups and downs are normal.")), h("div", { class: "row no-print" }, h("button", { class: "btn small ghost", onclick: exportCsv }, "Export CSV"), h("button", { class: "btn small ghost", onclick: () => print() }, "Print / PDF"))),
    h("div", { class: "row no-print", style: { marginBottom: "18px" } }, seg, custom),
    body,
  );
  queueMicrotask(() => load("30"));
  return { content };
}

function view(d) {
  const out = [];
  const series = d.daily.map((x) => x.overall);
  const cur = d.current?.overall;
  const lastTwo = d.assessments.filter((a) => a.overall != null).slice(-2);
  const dipped = lastTwo.length === 2 && lastTwo[1].overall < lastTwo[0].overall;

  out.push(
    h(
      "div",
      { class: "kpis" },
      h("div", { class: "kpi" }, h("div", { class: "v" }, cur == null ? "—" : fmtNum(cur)), h("div", { class: "l" }, "Current score")),
      h("div", { class: "kpi" }, h("div", { class: "v" }, d.baseline?.overall == null ? "—" : fmtNum(d.baseline.overall)), h("div", { class: "l" }, "Baseline")),
      h("div", { class: "kpi" }, h("div", { class: "v" }, d.improvementSinceBaseline == null ? "—" : `${d.improvementSinceBaseline > 0 ? "+" : ""}${fmtNum(d.improvementSinceBaseline, 1)}`), h("div", { class: "l" }, "Since baseline")),
      h("div", { class: "kpi" }, h("div", { class: "v" }, String(d.streak)), h("div", { class: "l" }, `Day streak · best ${d.longestStreak}`)),
      h("div", { class: "kpi" }, h("div", { class: "v" }, String(d.totalSessions)), h("div", { class: "l" }, "Sessions completed")),
      h("div", { class: "kpi" }, h("div", { class: "v" }, `${d.totalMinutes}`), h("div", { class: "l" }, `Practice minutes · ${d.speakingMinutes} speaking`)),
    ),
  );
  if (dipped) out.push(h("div", { class: "notice" }, "Your latest score is a little lower than the one before. That's normal — tiredness, a harder topic or a new technique can all cause a dip. What matters is the trend over weeks."));
  if (d.dailyObjective) out.push(h("div", { class: "notice" }, h("b", {}, "Daily objective: "), d.dailyObjective));

  out.push(
    h(
      "section",
      { class: "panel" },
      h("h2", {}, "Overall communication score"),
      series.filter((v) => v != null).length
        ? lineChart({ labels: d.daily.map((x) => x.day), series: [{ key: "overall", label: "Overall score", values: series }] })
        : h("p", { class: "muted" }, "No scored sessions in this period yet."),
    ),
  );

  if (d.baseline || d.current) {
    const axes = Object.keys(SKILL_LABELS).map((k) => ({ key: k, label: SKILL_LABELS[k], short: SHORT[k] }));
    out.push(
      h(
        "div",
        { class: "grid-2" },
        h("section", { class: "panel" }, h("h2", {}, "Skill distribution"), radarChart({ axes, series: [...(d.baseline ? [{ label: `Baseline (${fmtDate(d.baseline.date)})`, values: d.baseline.skills, dash: true }] : []), ...(d.current ? [{ label: "Current", values: d.current.skills }] : [])] })),
        h(
          "section",
          { class: "panel" },
          h("h2", {}, "Baseline vs current"),
          h(
            "div",
            { class: "table-wrap" },
            h(
              "table",
              { class: "data" },
              h("thead", {}, h("tr", {}, h("th", {}, "Skill"), h("th", { class: "num" }, "Baseline"), h("th", { class: "num" }, "Current"), h("th", { class: "num" }, "Change"))),
              h("tbody", {}, Object.keys(SKILL_LABELS).map((k) => {
                const b = d.baseline?.skills?.[k];
                const c = d.current?.skills?.[k];
                return h("tr", {}, h("td", {}, SKILL_LABELS[k]), h("td", { class: "num" }, b == null ? "not assessed" : fmtNum(b)), h("td", { class: "num" }, c == null ? "not assessed" : fmtNum(c)), h("td", { class: "num" }, b != null && c != null ? delta(c - b) : "—"));
              })),
            ),
          ),
        ),
      ),
    );
  }

  out.push(
    h(
      "section",
      { class: "stack" },
      h("h2", {}, "Skill trends"),
      h(
        "div",
        { class: "multiples" },
        TREND_SKILLS.map((k) => {
          const vals = d.daily.map((x) => x.skills?.[k] ?? null);
          const latest = vals.filter((v) => v != null).at(-1);
          return h("div", { class: "multiple" }, h("div", { class: "h" }, h("span", {}, SKILL_LABELS[k]), h("span", {}, latest == null ? "—" : fmtNum(latest))), vals.some((v) => v != null) ? lineChart({ labels: d.daily.map((x) => x.day), series: [{ key: k, label: SKILL_LABELS[k], values: vals }], height: 130, width: 300 }) : h("p", { class: "tiny" }, "Not assessed in this period."));
        }),
      ),
    ),
  );

  const periodTable = (rows, label, fmt) =>
    h(
      "section",
      { class: "panel" },
      h("h2", {}, label),
      rows.length
        ? h("div", { class: "table-wrap" }, h("table", { class: "data" }, h("thead", {}, h("tr", {}, h("th", {}, "Period"), h("th", { class: "num" }, "Average"), h("th", { class: "num" }, "Change"), h("th", { class: "num" }, "Scored sessions"))), h("tbody", {}, rows.map((r, i) => h("tr", {}, h("td", {}, fmt(r.period)), h("td", { class: "num" }, r.overall == null ? "—" : fmtNum(r.overall, 1)), h("td", { class: "num" }, i && rows[i - 1].overall != null && r.overall != null ? delta(Math.round((r.overall - rows[i - 1].overall) * 10) / 10) : "—"), h("td", { class: "num" }, String(r.sessions)))))))
        : h("p", { class: "muted" }, "No data yet."),
    );
  out.push(h("div", { class: "grid-2" }, periodTable(d.weekly, "Weekly performance", (p) => `Week of ${fmtDate(p)}`), periodTable(d.monthly, "Monthly performance", (p) => fmtDate(`${p}-01`, { month: "long", year: "numeric" }))));

  out.push(
    h(
      "section",
      { class: "panel" },
      h("h2", {}, "Practice activity"),
      d.activity.length ? barChart({ items: d.activity.map((a) => ({ label: a.day, value: Math.round((a.seconds ?? 0) / 6) / 10 })), unit: " min" }) : h("p", { class: "muted" }, "No completed sessions in this period."),
    ),
  );

  out.push(
    h(
      "div",
      { class: "grid-3" },
      h("section", { class: "panel" }, h("h3", {}, "Strengths"), d.strengths.length ? h("ul", {}, d.strengths.map((s) => h("li", {}, `${s.label} — ${fmtNum(s.score)}`))) : h("p", { class: "muted small" }, "Complete a scored session to see these.")),
      h("section", { class: "panel" }, h("h3", {}, "Areas to improve"), d.weaknesses.length ? h("ul", {}, d.weaknesses.map((s) => h("li", {}, `${s.label} — ${fmtNum(s.score)}`))) : h("p", { class: "muted small" }, "—")),
      h("section", { class: "panel" }, h("h3", {}, "Recommended next"), d.recommendations.length ? h("ul", {}, d.recommendations.map((r) => h("li", {}, r))) : h("p", { class: "muted small" }, "—")),
    ),
  );

  out.push(
    h(
      "div",
      { class: "grid-2" },
      h("section", { class: "panel" }, h("h3", {}, "Achievements"), d.achievements.length ? h("ul", {}, d.achievements.map((a) => h("li", {}, h("b", {}, a.title), ` — ${a.description}`, h("span", { class: "tiny" }, ` (${fmtDate(a.awarded_at)})`)))) : h("p", { class: "muted small" }, "Your achievements will appear here.")),
      h("section", { class: "panel" }, h("h3", {}, "Lessons"), h("p", { class: "small" }, `${d.lessons.completed.length} completed · ${d.lessons.pending.length} pending`), h("ul", { class: "small" }, d.lessons.pending.slice(0, 5).map((l) => h("li", {}, l.title)))),
    ),
  );

  out.push(
    h(
      "section",
      { class: "panel" },
      h("h2", {}, "Session reports"),
      d.sessions.length
        ? h("div", { class: "table-wrap" }, h("table", { class: "data" }, h("thead", {}, h("tr", {}, h("th", {}, "Date"), h("th", {}, "Session"), h("th", { class: "num" }, "Score"), h("th", { class: "num" }, "Minutes"), h("th", {}))), h("tbody", {}, d.sessions.map((s) => h("tr", {}, h("td", {}, fmtDate(s.ended_at)), h("td", {}, s.title), h("td", { class: "num" }, s.overall == null ? "—" : fmtNum(s.overall)), h("td", { class: "num" }, fmtNum((s.active_seconds ?? 0) / 60)), h("td", {}, h("a", { href: `#/report/${s.id}` }, "View report")))))))
        : h("p", { class: "muted" }, "No completed sessions in this period."),
    ),
  );
  return out;
}
