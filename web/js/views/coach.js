import { api } from "../api.js";
import { h, icon, toast, fmtNum, fmtDate } from "../ui.js";

export async function render({ store, navigate }) {
  const st = await api("/api/coach/state");
  const prefs = store.me.prefs;
  let minutes = prefs.sessionMinutes ?? 15;
  const autostart = new URLSearchParams(location.hash.split("?")[1] ?? "").get("start");

  const start = async (body) => {
    try {
      const s = await api("/api/coach/sessions", { method: "POST", body: { minutes, ...body } });
      navigate(`#/coach/session/${s.id}`);
    } catch (err) {
      toast(err.message, "bad");
    }
  };
  if (autostart === "initial" && st.needsInitialAssessment) {
    queueMicrotask(() => start({ kind: "initial" }));
  }

  const durationSeg = h(
    "div",
    { class: "seg", role: "group", "aria-label": "Session length" },
    [10, 15, 20, 30].map((m) =>
      h("button", { "aria-pressed": String(m === minutes), onclick: (e) => {
        minutes = m;
        for (const b of e.target.parentElement.children) b.setAttribute("aria-pressed", String(b === e.target));
        api("/api/me/prefs", { method: "PUT", body: { sessionMinutes: m } }).then((p) => (store.me.prefs = p));
      } }, `${m} min`),
    ),
  );

  if (st.needsInitialAssessment) {
    const content = h(
      "div",
      { class: "coach-mode" },
      h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "Communication Coach"), h("p", {}, "Speak Better. Think Clearly. Grow Confidently."))),
      h(
        "section",
        { class: "panel stack", style: { maxWidth: "720px" } },
        h("h2", {}, "Let's find your starting point"),
        h("p", {}, "Your coach will ask four short questions about your goals, then give you four speaking tasks: a professional introduction, a read-aloud passage, a story about a challenge, and a short opinion."),
        h("p", { class: "muted" }, "It takes about 10 minutes. Use your microphone if you can — fluency, pace and pronunciation can only be measured from speech. Anything that can't be measured reliably is marked “not assessed” instead of guessed."),
        h("p", { class: "muted small" }, "Accents are never penalised: pronunciation is judged by how easy you are to understand."),
        h("div", { class: "row" }, h("button", { class: "btn primary", onclick: () => start({ kind: "initial" }) }, icon("mic"), "Start my assessment")),
      ),
    );
    return { content };
  }

  const completed = st.lessons.filter((l) => l.status === "completed");
  const skillSelect = h("select", { "aria-label": "Skill to practise" }, st.skills.map((s) => h("option", { value: s.key }, s.label)));
  const scenarioSelect = h("select", { "aria-label": "Role-play scenario" }, st.scenarios.map((s) => h("option", { value: s.key }, s.title)));
  const revisionSelect = h("select", { "aria-label": "Lesson to revise" }, completed.length ? completed.map((l) => h("option", { value: l.id }, l.title)) : h("option", { value: "" }, "No completed lessons yet"));

  const choice = (title, desc, onclick, extra) => h("div", { class: "choice", role: "group", "aria-label": title }, h("b", {}, title), h("span", {}, desc), extra ?? null, h("div", {}, h("button", { class: "btn small primary", onclick }, "Start")));

  const weeks = new Map();
  for (const l of st.lessons) {
    if (!weeks.has(l.week)) weeks.set(l.week, []);
    weeks.get(l.week).push(l);
  }
  const plan = st.profile.plan ?? {};

  const assignment = st.assignment;
  const assignmentBox = assignment
    ? h(
        "section",
        { class: "panel stack" },
        h("div", { class: "row between" }, h("h3", { style: { margin: 0 } }, "Today's assignment"), h("span", { class: assignment.status === "done" ? "badge good" : "badge" }, assignment.status === "done" ? "Done" : fmtDate(assignment.day))),
        h("b", {}, assignment.title),
        h("p", { class: "muted", style: { margin: 0 } }, assignment.instructions),
        assignment.tips?.length ? h("ul", { class: "small muted", style: { margin: 0 } }, assignment.tips.map((t) => h("li", {}, t))) : null,
        h("label", { class: "row small" }, h("input", { type: "checkbox", class: "toggle", checked: assignment.status === "done", onchange: (e) => api(`/api/coach/assignments/${assignment.id}`, { method: "POST", body: { done: e.target.checked } }).then(() => toast(e.target.checked ? "Nice work — marked as done." : "Marked as not done.")) }), "I've completed it"),
      )
    : null;

  const last = st.lastSession;
  const content = h(
    "div",
    { class: "coach-mode" },
    h(
      "div",
      { class: "page-head" },
      h("div", {}, h("h1", {}, "Communication Coach"), h("p", {}, plan.dailyObjective ? `Today's objective: ${plan.dailyObjective}` : "Speak Better. Think Clearly. Grow Confidently.")),
      h("div", { class: "row" }, h("span", { class: "small muted" }, "Session length"), durationSeg),
    ),
    h(
      "div",
      { class: "kpis" },
      h("div", { class: "kpi" }, h("div", { class: "v" }, st.latestScore == null ? "—" : fmtNum(st.latestScore)), h("div", { class: "l" }, "Current score")),
      h("div", { class: "kpi" }, h("div", { class: "v" }, st.baselineScore == null ? "—" : fmtNum(st.baselineScore)), h("div", { class: "l" }, "Baseline")),
      h("div", { class: "kpi" }, h("div", { class: "v" }, String(st.profile.streak)), h("div", { class: "l" }, "Day streak")),
      h("div", { class: "kpi" }, h("div", { class: "v" }, String(st.profile.totalSessions)), h("div", { class: "l" }, "Sessions completed")),
    ),
    st.activeSession
      ? h("div", { class: "notice", style: { marginBottom: "16px", display: "flex", justifyContent: "space-between", gap: "12px", alignItems: "center", flexWrap: "wrap" } }, h("span", {}, "You have an unfinished session: ", h("b", {}, st.activeSession.title)), h("a", { class: "btn small primary", href: `#/coach/session/${st.activeSession.id}` }, "Continue previous lesson"))
      : null,
    h(
      "div",
      { class: "grid-2", style: { alignItems: "start" } },
      h(
        "div",
        { class: "stack" },
        h("h2", {}, "What would you like to do?"),
        h(
          "div",
          { class: "choice-grid" },
          st.nextLesson ? choice("Next planned lesson", st.nextLesson.title, () => start({ kind: "lesson", lessonId: st.nextLesson.id })) : choice("Refresh my plan", "All lessons are done — build the next programme from your latest scores.", async () => {
            try {
              await api("/api/coach/plan/refresh", { method: "POST" });
              navigate("#/coach");
            } catch (e) {
              toast(e.message, "bad");
            }
          }),
          choice("Revise a topic", "Go over a lesson you've completed.", () => revisionSelect.value ? start({ kind: "revision", lessonId: revisionSelect.value }) : toast("Complete a lesson first."), revisionSelect),
          choice("Practise a skill", "Targeted drills for one skill.", () => start({ kind: "practice", skill: skillSelect.value }), skillSelect),
          choice("Real-world role-play", "Interview, meeting, negotiation and more.", () => start({ kind: "roleplay", scenario: scenarioSelect.value }), scenarioSelect),
          choice("Daily speaking challenge", "One 60-second challenge with quick feedback.", () => start({ kind: "challenge" })),
          choice("Performance assessment", "The same benchmark tasks as your baseline, for a fair comparison.", () => start({ kind: "assessment" })),
        ),
        last
          ? h("section", { class: "panel tight stack" }, h("h3", { style: { margin: 0 } }, "Previous session"), h("div", { class: "row between" }, h("span", {}, last.title), last.report?.overallScore != null ? h("span", { class: "badge accent" }, `${Math.round(last.report.overallScore)}/100`) : null), last.report?.improvementAreas?.[0] ? h("p", { class: "small muted", style: { margin: 0 } }, "Next focus: ", last.report.improvementAreas[0]) : null, h("a", { class: "small", href: `#/report/${last.id}` }, "View report"))
          : null,
        assignmentBox,
      ),
      h(
        "section",
        { class: "panel stack" },
        h("div", { class: "row between" }, h("h2", { style: { margin: 0 } }, "Your learning plan"), h("button", { class: "btn small ghost", onclick: async (e) => {
          e.target.disabled = true;
          try {
            await api("/api/coach/plan/refresh", { method: "POST" });
            toast("Your plan was updated from your latest results.");
            navigate("#/coach");
          } catch (err) {
            toast(err.message, "bad");
            e.target.disabled = false;
          }
        } }, "Adapt plan")),
        plan.summary ? h("p", { class: "muted small", style: { margin: 0 } }, plan.summary) : null,
        [...weeks.entries()].map(([week, lessons]) =>
          h(
            "div",
            { class: "plan-week" },
            h("div", { class: "small muted" }, `Week ${week}`, plan.weeklyTargets?.find((w) => Number(w.week) === Number(week)) ? ` — ${plan.weeklyTargets.find((w) => Number(w.week) === Number(week)).target}` : ""),
            lessons.map((l) => h("div", { class: `lesson-row ${l.status}` }, h("span", { class: "st", "aria-label": l.status }, l.status === "completed" ? "✓" : ""), h("div", { class: "t" }, h("div", {}, l.title), h("div", { class: "tiny" }, l.kind === "revision" ? "Revision" : l.technique || l.description)), l.status !== "completed" ? h("button", { class: "btn small ghost", onclick: () => start({ kind: l.kind === "revision" ? "revision" : "lesson", lessonId: l.id }) }, "Start") : h("button", { class: "btn small ghost", onclick: () => start({ kind: "revision", lessonId: l.id }) }, "Revise"))),
          ),
        ),
        plan.monthlyGoals?.length ? h("div", {}, h("div", { class: "small muted" }, "This month's goals"), h("ul", { class: "small" }, plan.monthlyGoals.map((g) => h("li", {}, g)))) : null,
      ),
    ),
  );
  return { content };
}
