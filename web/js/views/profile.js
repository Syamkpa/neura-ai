import { h, fmtNum } from "../ui.js";
import { signOut } from "../app.js";

export async function render({ store }) {
  const { user, usage, limits } = store.me;
  const bar = (label, used, limit, unit = "") =>
    h("div", { class: "skill-bar" }, h("span", {}, label), h("div", { class: "track" }, h("div", { class: "fill", style: { width: `${limit ? Math.min(100, (used / limit) * 100) : 0}%` } })), h("span", { class: "val" }, limit == null ? fmtNum(used) : `${Math.round((used / Math.max(1, limit)) * 100)}%`), unit ? null : null);
  const role = { super_admin: "Super Administrator", admin: "Administrator", user: "Authorised user" }[user.role];
  const content = h(
    "div",
    { class: "stack", style: { maxWidth: "760px" } },
    h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "Profile"))),
    h("section", { class: "panel row", style: { gap: "18px" } },
      user.picture ? h("img", { src: user.picture, alt: "", width: 64, height: 64, style: { borderRadius: "50%" }, referrerpolicy: "no-referrer" }) : null,
      h("div", {}, h("h2", { style: { margin: 0 } }, user.name || user.email), h("div", { class: "muted" }, user.email), h("div", { class: "row", style: { marginTop: "6px" } }, h("span", { class: "badge accent" }, role), user.companionEnabled ? h("span", { class: "badge" }, "Companion") : null, user.coachEnabled ? h("span", { class: "badge" }, "Coach") : null)),
    ),
    h("section", { class: "panel stack" }, h("h2", {}, "Today's usage"), h("p", { class: "small muted", style: { margin: 0 } }, "Limits reset every day. Your administrator sets them to keep costs predictable."),
      h("div", { class: "skill-bars" },
        bar("AI messages", usage.messages, limits.messages),
        bar("Voice replies", usage.voiceChars, limits.voiceChars),
        bar("Listening time", usage.sttSeconds, limits.sttSeconds),
        bar("Coaching sessions", usage.coachSessions, limits.coachSessions),
      ),
    ),
    ["super_admin", "admin"].includes(user.role) ? h("section", { class: "panel" }, h("a", { class: "btn", href: "#/admin" }, "Open Administration")) : null,
    h("section", { class: "panel" }, h("p", { class: "small muted" }, "You sign in with Google. To change your name or photo, update your Google account."), h("button", { class: "btn", onclick: signOut }, "Sign out")),
    h("p", { class: "tiny" }, "Neura AI · Intelligence That Understands You · Developed by Syam"),
  );
  return { content };
}
