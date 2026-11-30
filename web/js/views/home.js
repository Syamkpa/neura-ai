import { api } from "../api.js";
import { h, icon, fmtNum } from "../ui.js";
import { Orb } from "../orb.js";
import { sparkline } from "../charts.js";
import { canInstall, isPhoneSized, onInstallChange } from "../pwa.js";
import { themeButton } from "../app.js";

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
  const last = convs[0];

  if (u.companionEnabled) {
    const canvas = h("canvas", { class: "mini-orb", "aria-hidden": "true" });
    cards.append(
      h(
        "section",
        { class: "xp companion", "aria-labelledby": "xp-companion" },
        canvas,
        h("span", { class: "xp-icon", "aria-hidden": "true" }, icon("chat")),
        h("h2", { id: "xp-companion" }, "Neura Companion"),
        h("p", { class: "tagline" }, "Intelligence that understands you."),
        h("p", { class: "xp-desc" }, "Explore ideas, ask questions, discuss challenges or simply have a natural conversation with your personal AI companion."),
        h(
          "div",
          { class: "actions" },
          h("a", { class: "btn primary lg", href: "#/companion" }, icon("chat"), "Start conversation", icon("arrowRight")),
          last ? h("a", { class: "btn ghost", href: `#/companion/${last.id}` }, "Continue previous") : null,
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
        h("div", { class: "xp-bars", "aria-hidden": "true" }, h("i"), h("i"), h("i")),
        h("span", { class: "xp-icon", "aria-hidden": "true" }, icon("bars")),
        h("h2", { id: "xp-coach" }, "Communication Coach"),
        h("p", { class: "tagline" }, "Speak clearly. Grow confidently."),
        h("p", { class: "xp-desc" }, "Improve communication skills, build confidence, receive personalized feedback and track your progress."),
        coach.needsInitialAssessment
          ? null
          : h(
              "div",
              { class: "scoreline" },
              h("div", {}, h("div", { class: "big" }, coach.latestScore == null ? "—" : fmtNum(coach.latestScore), h("small", {}, " /100")), h("div", { class: "tiny" }, "Communication score")),
              h("div", {}, h("div", { class: "big sm" }, String(coach.profile.streak)), h("div", { class: "tiny" }, "day streak")),
              scores.length > 1 ? h("div", { class: "spark" }, sparkline(scores)) : null,
            ),
        coach.nextLesson && !coach.needsInitialAssessment ? h("p", { class: "small muted next-lesson" }, "Next lesson: ", h("b", {}, coach.nextLesson.title)) : null,
        h(
          "div",
          { class: "actions" },
          resume
            ? h("a", { class: "btn primary lg violet", href: `#/coach/session/${resume.id}` }, icon("wave"), coach.needsInitialAssessment ? "Continue assessment" : "Continue training", icon("arrowRight"))
            : coach.needsInitialAssessment
              ? h("a", { class: "btn primary lg violet", href: "#/coach?start=initial" }, icon("wave"), "Start assessment", icon("arrowRight"))
              : h("a", { class: "btn primary lg violet", href: "#/coach" }, icon("wave"), "Continue training", icon("arrowRight")),
          coach.needsInitialAssessment ? null : h("a", { class: "btn ghost", href: "#/progress" }, "View progress"),
        ),
      ),
    );
  }

  // Quick-start suggestions (only for experiences this account can use).
  const chip = (href, ic, label) => h("a", { class: "chip", href }, icon(ic), h("span", {}, label));
  const q = (text) => `#/companion?q=${encodeURIComponent(text)}`;
  const chips = [
    u.companionEnabled ? chip("#/companion", "sparkle", "Ask me anything") : null,
    u.companionEnabled ? chip(q("Let's talk about my day."), "calendar", "Let's talk about your day") : null,
    u.companionEnabled ? chip(q("Teach me something interesting I probably don't know."), "cap", "Learn something new") : null,
    u.coachEnabled && coach && !coach.needsInitialAssessment ? chip("#/coach", "briefcase", "Practice an interview") : null,
    u.coachEnabled ? chip("#/coach", "mic", "Improve public speaking") : null,
    u.coachEnabled ? chip("#/coach", "target", "Build my confidence") : null,
    u.companionEnabled && last ? chip(`#/companion/${last.id}`, "history", "Continue previous conversation") : null,
  ].filter(Boolean);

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
    { class: "home" },
    h("div", { class: "home-top" }, h("div", { class: "welcome" }, h("p", { class: "eyebrow" }, "Your space to think and grow"), h("h1", {}, `${greeting()}${first ? ", " : ""}`, first ? h("span", { class: "grad" }, `${first}.`) : "."), h("p", { class: "lead" }, "What's on your mind today?")), themeButton("home-theme")),
    denied ? h("div", { class: "notice warn", style: { marginBottom: "16px" } }, "That part of Neura AI isn't enabled for your account. Ask your administrator if you need it.") : null,
    installSlot,
    cards.children.length ? cards : h("div", { class: "notice" }, "No experiences are enabled for your account yet. Please contact your administrator."),
    chips.length ? h("section", { class: "quick", "aria-labelledby": "quick-h" }, h("h2", { id: "quick-h" }, icon("sparkle"), "Something to get you started"), h("div", { class: "chips" }, chips)) : null,
  );
  return { content };
}
