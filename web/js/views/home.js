import { api } from "../api.js";
import { h, icon, fmtNum } from "../ui.js";
import { Orb } from "../orb.js";
import { sparkline } from "../charts.js";
import { canInstall, isPhoneSized, onInstallChange } from "../pwa.js";

function greeting() {
  const hr = new Date().getHours();
  return hr < 12 ? "Good morning" : hr < 17 ? "Good afternoon" : "Good evening";
}

export async function render({ store, onLeave, params }) {
  const u = store.me.user;
  const first = (u.name || "").split(" ")[0];
  const denied = new URLSearchParams(location.hash.split("?")[1] ?? "").get("denied");

  const [convs, coach, prog] = await Promise.all([
    u.companionEnabled ? api("/api/companion/conversations").catch(() => []) : [],
    u.coachEnabled ? api("/api/coach/state").catch(() => null) : null,
    u.coachEnabled ? api("/api/coach/progress").catch(() => null) : null,
  ]);
  void params;

  const cards = h("div", { class: "experiences" });

  if (u.companionEnabled) {
    const canvas = h("canvas", { class: "mini-orb", "aria-hidden": "true" });
    const last = convs[0];
    cards.append(
      h(
        "section",
        { class: "xp companion", "aria-labelledby": "xp-companion" },
        canvas,
        h("h2", { id: "xp-companion" }, "Neura Companion"),
        h("p", { class: "tagline" }, "An Intelligent Companion That Understands You."),
        h("p", { class: "muted", style: { maxWidth: "46ch" } }, "Talk naturally by voice or type. Ask anything — science, work, life — or think through something on your mind. Evidence-based, honest and private."),
        h("div", { class: "feats" }, h("span", { class: "badge accent" }, icon("mic"), "Hands-free voice"), h("span", { class: "badge" }, "General knowledge"), h("span", { class: "badge" }, "Emotional support"), h("span", { class: "badge" }, "Malayalam · English · हिन्दी · தமிழ் · العربية")),
        h(
          "div",
          { class: "actions" },
          h("a", { class: "btn primary", href: "#/companion" }, icon("mic"), "Start conversation"),
          last ? h("a", { class: "btn", href: `#/companion/${last.id}` }, "Continue previous conversation") : null,
        ),
      ),
    );
    queueMicrotask(() => {
      const orb = new Orb(canvas, { getLevel: () => 0.015 });
      onLeave(() => orb.destroy());
    });
  }

  if (u.coachEnabled && coach) {
    const scores = (prog?.assessments ?? []).map((a) => a.overall).filter((v) => v != null).slice(-12);
    const resume = coach.activeSession;
    cards.append(
      h(
        "section",
        { class: "xp coach", "aria-labelledby": "xp-coach" },
        h("h2", { id: "xp-coach" }, "Communication Coach"),
        h("p", { class: "tagline" }, "Speak Better. Think Clearly. Grow Confidently."),
        coach.needsInitialAssessment
          ? h("p", { class: "muted" }, "Start with a 10-minute voice assessment. Your coach will measure where you are today and build a personal training plan.")
          : h(
              "div",
              { class: "scoreline" },
              h("div", {}, h("div", { class: "big" }, coach.latestScore == null ? "—" : fmtNum(coach.latestScore), h("small", {}, " /100")), h("div", { class: "small muted" }, "Communication score")),
              h("div", {}, h("div", { class: "big", style: { fontSize: "2rem" } }, String(coach.profile.streak)), h("div", { class: "small muted" }, coach.profile.streak === 1 ? "day streak" : "day streak")),
              scores.length > 1 ? h("div", { class: "spark" }, sparkline(scores)) : null,
            ),
        coach.nextLesson ? h("p", { class: "small muted" }, "Next lesson: ", h("b", {}, coach.nextLesson.title)) : null,
        h(
          "div",
          { class: "actions" },
          coach.needsInitialAssessment
            ? h("a", { class: "btn primary", href: "#/coach?start=initial" }, "Start my assessment")
            : h("a", { class: "btn primary", href: "#/coach" }, "Start coaching session"),
          resume ? h("a", { class: "btn", href: `#/coach/session/${resume.id}` }, "Continue previous lesson") : null,
          coach.needsInitialAssessment ? null : h("a", { class: "btn ghost", href: "#/progress" }, "View progress dashboard"),
        ),
      ),
    );
  }

  // Phones only: a small, dismissable suggestion to add Neura to the home screen.
  const installSlot = h("div");
  const showInstall = () => {
    let hidden = false;
    try {
      hidden = localStorage.getItem("neura.installHint") === "hidden";
    } catch {
      /* ignore */
    }
    installSlot.replaceChildren();
    if (hidden || !isPhoneSized() || !canInstall()) return;
    installSlot.append(
      h("section", { class: "panel install-card", style: { marginBottom: "16px" } },
        h("img", { src: "assets/icon-192.png", alt: "" }),
        h("div", { class: "txt" }, h("b", {}, "Put Neura on your home screen"), h("span", { class: "small muted" }, "Opens full-screen like an app. No app store needed.")),
        h("div", { class: "row", style: { gap: "6px", flexWrap: "nowrap" } },
          h("a", { class: "btn primary small", href: "#/install" }, "How"),
          h("button", { class: "btn ghost small", "aria-label": "Hide this suggestion", onclick: () => {
            try {
              localStorage.setItem("neura.installHint", "hidden");
            } catch {
              /* ignore */
            }
            installSlot.replaceChildren();
          } }, icon("close")))));
  };
  showInstall();
  onLeave(onInstallChange(showInstall));

  const content = h(
    "div",
    {},
    h("div", { class: "welcome" }, h("h1", {}, `${greeting()}${first ? `, ${first}` : ""}.`), h("p", { class: "muted" }, "What would you like to do today?")),
    denied ? h("div", { class: "notice warn", style: { marginBottom: "16px" } }, "That part of Neura AI isn't enabled for your account. Ask your administrator if you need it.") : null,
    installSlot,
    cards.children.length ? cards : h("div", { class: "notice" }, "No experiences are enabled for your account yet. Please contact your administrator."),
  );
  return { content };
}
