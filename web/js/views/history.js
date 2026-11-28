import { api } from "../api.js";
import { h, icon, fmtDateTime, fmtNum, toast, clear } from "../ui.js";

export async function render({ store }) {
  const u = store.me.user;
  const body = h("div");
  let tab = u.companionEnabled ? "companion" : "coach";
  const seg = h("div", { class: "seg", role: "tablist" });

  const showCompanion = async () => {
    const list = await api("/api/companion/conversations");
    clear(body).append(
      list.length
        ? h("div", {}, list.map((c) => h("div", { class: "list-item" }, h("div", { style: { minWidth: 0 } }, h("a", { href: `#/companion/${c.id}` }, c.title), h("div", { class: "tiny" }, `${fmtDateTime(c.updated_at)} · ${c.message_count} messages`)), h("button", { class: "btn icon-btn ghost", "aria-label": `Delete ${c.title}`, onclick: async (e) => {
            if (!confirm("Delete this conversation?")) return;
            await api(`/api/companion/conversations/${c.id}`, { method: "DELETE" });
            e.currentTarget.closest(".list-item").remove();
            toast("Conversation deleted");
          } }, icon("trash")))))
        : h("div", { class: "empty" }, "No saved conversations. ", h("a", { href: "#/companion" }, "Start one")),
    );
  };
  const showCoach = async () => {
    const d = await api("/api/coach/progress");
    clear(body).append(
      d.sessions.length
        ? h("div", {}, d.sessions.map((s) => h("div", { class: "list-item" }, h("div", { style: { minWidth: 0 } }, h("a", { href: `#/report/${s.id}` }, s.title), h("div", { class: "tiny" }, `${fmtDateTime(s.ended_at)} · ${fmtNum((s.active_seconds ?? 0) / 60)} min`)), s.overall != null ? h("span", { class: "badge accent" }, `${Math.round(s.overall)}/100`) : h("span", { class: "badge" }, "Not scored"))))
        : h("div", { class: "empty" }, "No completed coaching sessions yet."),
    );
  };
  const tabs = [u.companionEnabled ? ["companion", "Companion conversations", showCompanion] : null, u.coachEnabled ? ["coach", "Coaching sessions", showCoach] : null].filter(Boolean);
  for (const [key, label, fn] of tabs) {
    seg.append(h("button", { role: "tab", "aria-pressed": String(key === tab), onclick: (e) => {
      tab = key;
      for (const b of seg.children) b.setAttribute("aria-pressed", String(b === e.currentTarget));
      fn();
    } }, label));
  }
  queueMicrotask(() => tabs.find((t) => t[0] === tab)?.[2]());
  const content = h("div", {}, h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "Conversation history"), h("p", {}, "Companion and Coach histories are kept separately."))), seg, h("div", { style: { marginTop: "18px" } }, body));
  return { content };
}
