import { api } from "../api.js";
import { h, fmtNum, fmtDateTime, download, SKILL_ORDER, SKILL_LABELS, icon, toast } from "../ui.js";

export async function render({ params, navigate }) {
  const r = await api(`/api/coach/reports/${params[0]}`);
  const mins = Math.round((r.durationSeconds ?? 0) / 60);
  const skills = SKILL_ORDER.map((k) => ({ k, v: r.skillScores?.[k] }));

  const content = h(
    "div",
    { class: "coach-mode stack" },
    h(
      "div",
      { class: "report-head" },
      h("div", {}, h("p", { class: "muted small", style: { margin: 0 } }, `${fmtDateTime(r.sessionDate)} · ${mins} min${r.speakingSeconds ? ` · ${Math.round(r.speakingSeconds / 60)} min speaking` : ""}`), h("h1", {}, r.lesson), r.kind === "initial" ? h("span", { class: "badge accent" }, "Baseline assessment") : null),
      h("div", { class: "row no-print" }, h("button", { class: "btn small ghost", onclick: () => print() }, icon("print"), "Print / PDF"), h("button", { class: "btn small ghost", onclick: () => download(`neura-report-${r.sessionDate.slice(0, 10)}.json`, JSON.stringify(r, null, 2)) }, icon("download"), "Download"), h("a", { class: "btn small", href: "#/coach" }, "Back to Coach")),
    ),
    h(
      "div",
      { class: "kpis" },
      h("div", { class: "kpi" }, h("div", { class: "v" }, r.overallScore == null ? "—" : fmtNum(r.overallScore)), h("div", { class: "l" }, "Overall score")),
      h("div", { class: "kpi" }, h("div", { class: "v" }, r.previousComparable?.score == null ? "—" : fmtNum(r.previousComparable.score)), h("div", { class: "l" }, "Previous comparable session")),
      h("div", { class: "kpi" }, h("div", { class: `v ${r.change > 0 ? "up" : r.change < 0 ? "down" : ""}` }, r.change == null ? "—" : `${r.change > 0 ? "+" : ""}${fmtNum(r.change, 1)}`), h("div", { class: "l" }, "Change")),
    ),
    r.partial ? h("div", { class: "notice" }, `Not assessed this time: ${r.notAssessed.map((k) => SKILL_LABELS[k]).join(", ")}. These skills need ${r.notAssessed.some((k) => ["fluency", "pronunciation", "pace"].includes(k)) ? "spoken answers" : "a little more speech"} to measure reliably, so the overall score uses only the skills that were measured.`) : null,
    r.change != null && r.change < 0 ? h("div", { class: "notice" }, "A lower score than last time is part of normal learning. Look at the specific corrections below — they're the quickest way to move up again.") : null,
    h(
      "section",
      { class: "panel" },
      h("h2", {}, "Skill scores"),
      h(
        "div",
        { class: "skill-bars" },
        skills.map(({ k, v }) => h("div", { class: "skill-bar", title: v?.evidence ?? "" }, h("span", {}, SKILL_LABELS[k]), h("div", { class: "track" }, h("div", { class: "fill", style: { width: `${v?.assessed ? v.score : 0}%` } })), h("span", { class: "val" }, v?.assessed ? fmtNum(v.score) : "n/a"))),
      ),
      h("details", { style: { marginTop: "14px" } }, h("summary", { class: "small" }, "How each score was measured"), h("ul", { class: "small muted" }, skills.filter(({ v }) => v).map(({ k, v }) => h("li", {}, h("b", {}, `${SKILL_LABELS[k]}: `), v.evidence || v.method)))),
    ),
    h(
      "div",
      { class: "grid-2" },
      h("section", { class: "panel" }, h("h2", {}, "What went well"), r.achievements?.length ? h("ul", {}, r.achievements.map((a) => h("li", {}, a))) : h("p", { class: "muted" }, "—")),
      h("section", { class: "panel" }, h("h2", {}, "Work on next"), r.improvementAreas?.length ? h("ul", {}, r.improvementAreas.map((a) => h("li", {}, a))) : h("p", { class: "muted" }, "—")),
    ),
    r.mistakes?.length
      ? h("section", { class: "panel stack" }, h("h2", {}, "Corrections from your answers"), r.mistakes.map((m) => h("div", { class: "corr" }, h("div", { class: "o" }, m.original), h("div", { class: "i" }, m.improved), h("div", { class: "tiny" }, m.explanation))))
      : null,
    h(
      "div",
      { class: "grid-2" },
      h("section", { class: "panel" }, h("h2", {}, "Tips for you"), r.tips?.length ? h("ul", {}, r.tips.map((t) => h("li", {}, t))) : h("p", { class: "muted" }, "—")),
      h("section", { class: "panel" }, h("h2", {}, "Daily speaking challenge"), h("p", {}, r.challenge || "—"), h("p", { class: "small muted" }, "Recommended next lesson: ", h("b", {}, r.nextLesson || "—"))),
    ),
    r.newAchievements?.length ? h("div", { class: "notice" }, "New achievement: ", r.newAchievements.map((a) => a.title).join(", ")) : null,
    whatsNext(navigate),
  );
  return { content };
}

/** Clear next steps at the end of a report (especially on phones, where the report is long). */
function whatsNext(navigate) {
  const startNext = h("button", { class: "btn primary", onclick: async () => {
    startNext.disabled = true;
    try {
      const st = await api("/api/coach/state");
      if (!st.nextLesson) {
        toast("All planned lessons are done — refresh your plan on the Coach page.");
        return navigate("#/coach");
      }
      const s = await api("/api/coach/sessions", { method: "POST", body: { kind: "lesson", lessonId: st.nextLesson.id } });
      navigate(`#/coach/session/${s.id}`);
    } catch (err) {
      toast(err.message, "bad");
    } finally {
      startNext.disabled = false;
    }
  } }, icon("next"), "Start next lesson");
  return h("section", { class: "panel whats-next no-print" },
    h("h2", {}, "What's next?"),
    h("div", { class: "row" },
      startNext,
      h("a", { class: "btn", href: "#/coach" }, "More options"),
      h("a", { class: "btn ghost", href: "#/progress" }, "My progress")));
}
