import { api } from "../api.js";
import { applyTheme, signOut } from "../app.js";
import { h, icon, toast, clear, download, fmtDate } from "../ui.js";

export async function render({ store }) {
  const u = store.me.user;
  const p = () => store.me.prefs;
  const save = async (patch, msg = "Saved") => {
    try {
      store.me.prefs = await api("/api/me/prefs", { method: "PUT", body: patch });
      if (patch.theme) applyTheme(patch.theme);
      toast(msg);
    } catch (e) {
      toast(e.message, "bad");
    }
  };
  const toggle = (key, title, desc, onMsg) =>
    h("label", { class: "switch" }, h("span", { class: "txt" }, h("b", {}, title), desc ? h("span", {}, desc) : null), h("input", { type: "checkbox", class: "toggle", checked: !!p()[key], onchange: (e) => save({ [key]: e.target.checked }, onMsg?.(e.target.checked)) }));
  const select = (key, label, options, hint) =>
    h("label", { class: "field" }, label, hint ? h("span", { class: "hint" }, hint) : null, h("select", { onchange: (e) => save({ [key]: e.target.value === "" ? null : isNaN(e.target.value) || key.endsWith("Voice") ? e.target.value : Number(e.target.value) }) }, options.map(([v, l]) => h("option", { value: v ?? "", selected: String(p()[key] ?? "") === String(v ?? "") }, l))));

  const langs = [["auto", "Detect automatically"], ["en", "English"], ["ml", "Malayalam"], ["hi", "Hindi"], ["ta", "Tamil"], ["ar", "Arabic"]];
  const voices = [[null, "Default voice"], ...store.me.voices.map((v) => [v.voiceId, `${v.name} — ${v.gender}${v.accent ? `, ${v.accent}` : ""}`])];
  const speeds = [[0.8, "Slower"], [0.9, "A little slower"], [1, "Normal"], [1.1, "A little faster"], [1.2, "Faster"]];

  // My city: automatic (from the connection, follows you when you travel) or a city you choose.
  const cityField = () => {
    const isAuto = () => p().city == null || p().city === "auto";
    const detected = store.me.location ? `${store.me.location.city}, ${store.me.location.country}` : "not detected yet (Manama, Bahrain is used)";
    const status = h("span", { class: "small muted" });
    const input = h("input", { type: "text", maxlength: 80, autocomplete: "address-level2", placeholder: "For example Kochi, India", "aria-label": "Your city", value: isAuto() ? "" : p().city,
      onchange: (e) => e.target.value.trim() && save({ city: e.target.value.trim() }, "City saved") });
    const refresh = () => {
      status.textContent = isAuto() ? `Detected automatically: ${detected}. Updates when you travel.` : "Local weather and news use the city below.";
      input.hidden = isAuto();
    };
    const auto = h("input", { type: "checkbox", class: "toggle", checked: isAuto(), onchange: async (e) => {
      if (e.target.checked) await save({ city: "auto" }, "City will be detected automatically");
      else if (input.value.trim()) await save({ city: input.value.trim() }, "City saved");
      else {
        store.me.prefs = { ...store.me.prefs, city: "" };
        input.hidden = false;
        input.focus();
      }
      refresh();
    } });
    refresh();
    return h("div", { class: "stack", style: { gap: "8px" } },
      h("label", { class: "switch" }, h("span", { class: "txt" }, h("b", {}, "Detect my city automatically"), h("span", {}, "For local weather and local news.")), auto),
      status,
      input);
  };

  const memSection = (context, label) => {
    const list = h("div");
    const input = h("input", { type: "text", placeholder: `Add something for ${label} to remember`, "aria-label": `New ${label} memory` });
    const refresh = async () => {
      const items = await api(`/api/memory/${context}`);
      clear(list).append(
        items.length
          ? items.map((m) => {
              const text = h("span", { style: { minWidth: 0, overflowWrap: "anywhere" } }, m.content);
              return h(
                "div",
                { class: "list-item" },
                h("div", { style: { minWidth: 0 } }, text, h("div", { class: "tiny" }, `${m.source === "auto" ? "Learned" : "Added"} ${fmtDate(m.updated_at)}`)),
                h("div", { class: "row", style: { flexWrap: "nowrap" } },
                  h("button", { class: "btn icon-btn ghost", "aria-label": "Edit memory", onclick: async () => {
                    const v = prompt("Edit memory", m.content);
                    if (v == null || !v.trim()) return;
                    await api(`/api/memory/${context}/${m.id}`, { method: "PUT", body: { content: v } });
                    refresh();
                  } }, icon("edit")),
                  h("button", { class: "btn icon-btn ghost", "aria-label": "Delete memory", onclick: async () => {
                    await api(`/api/memory/${context}/${m.id}`, { method: "DELETE" });
                    refresh();
                  } }, icon("trash"))),
              );
            })
          : h("p", { class: "muted small" }, "Nothing remembered."),
      );
    };
    queueMicrotask(refresh);
    return h(
      "div",
      { class: "stack" },
      h("div", { class: "row between" }, h("h3", { style: { margin: 0 } }, `${label} memories`), h("button", { class: "btn small ghost danger", onclick: async () => {
        if (!confirm(`Delete all ${label} memories?`)) return;
        await api(`/api/memory/${context}`, { method: "DELETE" });
        refresh();
      } }, "Clear all")),
      h("div", { class: "row", style: { flexWrap: "nowrap" } }, input, h("button", { class: "btn small", onclick: async () => {
        if (!input.value.trim()) return;
        await api(`/api/memory/${context}`, { method: "POST", body: { content: input.value } });
        input.value = "";
        refresh();
      } }, "Add")),
      list,
    );
  };

  const delData = async (type, label) => {
    if (!confirm(`Permanently delete ${label}? This can't be undone.`)) return;
    await api(`/api/me/data?type=${type}`, { method: "DELETE" });
    toast(`Deleted ${label}.`);
  };

  const content = h(
    "div",
    { class: "stack" },
    h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "Settings"), h("p", {}, "Your preferences apply on every device you sign in to."))),
    h("div", { class: "grid-2", style: { alignItems: "start" } },
      h("div", { class: "stack" },
        h("section", { class: "panel stack" }, h("h2", {}, "Appearance & language"),
          h("div", { class: "seg", role: "group", "aria-label": "Theme" }, [["system", "System"], ["dark", "Dark"], ["light", "Light"]].map(([v, l]) => h("button", { "aria-pressed": String(p().theme === v), onclick: (e) => {
            for (const b of e.target.parentElement.children) b.setAttribute("aria-pressed", String(b === e.target));
            save({ theme: v });
          } }, l))),
          select("language", "Conversation language", langs, "Automatic detection handles mixed Malayalam–English and other mixes."),
          select("knowledgeLevel", "Explanation level", [["adaptive", "Adapt to me"], ["simple", "Simple"], ["standard", "Standard"], ["expert", "Expert"]]),
          select("ageGroup", "Age group", [["adult", "Adult"], ["teen", "Teenager (extra safeguards)"]]),
          cityField(),
        ),
        h("section", { class: "panel stack" }, h("h2", {}, "Voice"),
          u.companionEnabled ? select("companionVoice", "Companion voice", voices) : null,
          u.companionEnabled ? select("companionSpeed", "Companion speaking speed", speeds) : null,
          u.coachEnabled ? select("coachVoice", "Coach voice", voices) : null,
          u.coachEnabled ? select("coachSpeed", "Coach speaking speed", speeds) : null,
          !store.me.voices.length ? h("p", { class: "tiny" }, "Your administrator hasn't added a voice list yet; the default voice is used.") : null,
          h("div", {},
            toggle("voiceReplies", "Speak Companion replies aloud", "Same as the speaker button on the conversation screen. Turn off to read replies only and save voice credits. Using the microphone turns it back on."),
            toggle("autoListen", "Keep listening after each reply", "Hands-free: the microphone reopens automatically."),
            toggle("bargeIn", "Let me interrupt", "If you start talking while Neura speaks, it stops and listens. Headphones work best."),
          ),
        ),
        u.coachEnabled ? h("section", { class: "panel stack" }, h("h2", {}, "Coaching"),
          select("correctionMode", "Corrections", [["end", "After each exercise"], ["immediate", "Immediately"]]),
          select("sessionMinutes", "Default session length", [[10, "10 minutes"], [15, "15 minutes"], [20, "20 minutes"], [30, "30 minutes"]]),
          h("div", {}, toggle("realtimeAssessment", "Show live measurements", "Words per minute and filler words after each spoken answer.")),
        ) : null,
      ),
      h("div", { class: "stack" },
        h("section", { class: "panel stack", id: "memory" }, h("h2", {}, "Memory & privacy"),
          h("p", { class: "small muted" }, "Companion and Coach have separate memories. Nothing from Companion conversations is used for coaching scores."),
          h("div", {},
            u.companionEnabled ? toggle("companionMemory", "Companion memory", "Let Neura Companion remember things you tell it across conversations.", (on) => (on ? "Companion memory is on" : "Companion memory is off")) : null,
            u.coachEnabled ? toggle("coachMemory", "Coach memory", "Let the Coach remember your goals and difficulties.") : null,
            u.companionEnabled ? toggle("saveHistory", "Save Companion conversations", "Off = private mode: conversations aren't stored.") : null,
            toggle("liveSearch", "Live news and web search", "Latest news from official and trusted outlets (with sources and dates), plus prices and other current facts. Weather works even when this is off."),
          ),
          h("p", { class: "tiny" }, "Raw audio is never stored. Speech is converted to text by ElevenLabs and discarded."),
          u.companionEnabled ? memSection("companion", "Companion") : null,
          u.coachEnabled ? memSection("coach", "Coach") : null,
        ),
        h("section", { class: "panel stack" }, h("h2", {}, "Your data"),
          h("p", { class: "small muted" }, store.me.providers),
          h("div", { class: "row" }, h("button", { class: "btn small", onclick: async () => download("neura-ai-my-data.json", JSON.stringify(await api("/api/me/export"), null, 2)) }, icon("download"), "Export my data")),
          h("div", { class: "row" },
            u.companionEnabled ? h("button", { class: "btn small ghost danger", onclick: () => delData("companion", "all Companion conversations") }, "Delete Companion history") : null,
            u.coachEnabled ? h("button", { class: "btn small ghost danger", onclick: () => delData("coach", "all coaching sessions") }, "Delete coaching sessions") : null,
            h("button", { class: "btn small ghost danger", onclick: () => delData("memories", "all memories") }, "Delete all memories"),
            h("button", { class: "btn small ghost danger", onclick: () => delData("all", "everything (history, memories, scores and plan)") }, "Delete everything"),
          ),
        ),
        h("button", { class: "btn", onclick: signOut }, icon("logout"), "Sign out"),
      ),
    ),
  );
  return { content };
}
