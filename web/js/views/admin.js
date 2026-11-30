import { api } from "../api.js";
import { h, icon, toast, clear, fmtDateTime, fmtMoney, fmtNum, fmtDate } from "../ui.js";
import { barChart } from "../charts.js";

const TABS = [
  ["overview", "Overview"],
  ["users", "Users & access"],
  ["usage", "Usage & cost"],
  ["voices", "Voices"],
  ["models", "AI models"],
  ["limits", "Limits & features"],
  ["prompts", "Prompts"],
  ["security", "Security log"],
  ["health", "System health"],
];

export async function render({ params, store }) {
  const tab = TABS.some((t) => t[0] === params[0]) ? params[0] : "overview";
  const isSuper = store.me.user.role === "super_admin";
  const body = h("div", { class: "stack" });
  const nav = h("div", { class: "seg", role: "tablist", style: { marginBottom: "20px" } }, TABS.map(([k, l]) => h("button", { role: "tab", "aria-pressed": String(k === tab), onclick: () => (location.hash = `#/admin/${k}`) }, l)));
  const content = h("div", {}, h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "Administration"), h("p", {}, "Conversation and coaching content is private to each user and never shown here."))), nav, body);
  const views = { overview, users, usage, voices, models, limits, prompts, security, health };
  queueMicrotask(async () => {
    try {
      clear(body).append(...[].concat(await views[tab]({ isSuper, store })).filter((x) => x != null));
    } catch (err) {
      clear(body).append(h("div", { class: "notice bad" }, err.message));
    }
  });
  return { content };
}

const kpi = (v, l) => h("div", { class: "kpi" }, h("div", { class: "v" }, v), h("div", { class: "l" }, l));
const statusBadge = (ok, yes = "Configured", no = "Not configured") => h("span", { class: ok ? "badge good" : "badge warn" }, ok ? yes : no);

async function overview() {
  const o = await api("/api/admin/overview");
  const total = Object.values(o.users).reduce((a, b) => a + b, 0);
  const sum = (kind, f) => o.today.filter((r) => !kind || r.kind === kind).reduce((s, r) => s + (r[f] ?? 0), 0);
  const budgetPct = o.budget ? Math.round((o.monthCost / o.budget) * 100) : null;
  return [
    h("div", { class: "kpis" }, kpi(String(total), "Registered users"), kpi(String(o.users.active ?? 0), "Active"), kpi(String(o.activeLast7Days), "Used in last 7 days"), kpi(String(o.users.suspended ?? 0), "Suspended"), kpi(String(o.users.pending ?? 0), "Pending requests"), kpi(String(o.users.deactivated ?? 0), "Deactivated")),
    h("div", { class: "kpis" }, kpi(fmtMoney(o.monthCost), `Estimated cost this month${budgetPct != null ? ` · ${budgetPct}% of $${o.budget}` : ""}`), kpi(fmtMoney(sum(null, "cost")), "Estimated cost today"), kpi(fmtNum(sum("llm", "requests")), "AI requests today"), kpi(fmtNum(sum("tts", "characters")), "Voice characters today"), kpi(fmtNum(sum("stt", "seconds") / 60, 1), "Listening minutes today")),
    budgetPct != null && budgetPct >= 80 ? h("div", { class: "notice warn" }, `Monthly budget is ${budgetPct}% used. Requests stop at 100% until you raise it in Limits & features.`) : null,
    o.users.pending ? h("div", { class: "notice warn" }, `${o.users.pending} access request(s) waiting. `, h("a", { href: "#/admin/users" }, "Review")) : null,
    h("div", { class: "grid-2" },
      h("section", { class: "panel stack" }, h("h3", {}, "Today by experience"), h("table", { class: "data" }, h("thead", {}, h("tr", {}, h("th", {}, "Experience"), h("th", {}, "Type"), h("th", { class: "num" }, "Requests"), h("th", { class: "num" }, "Failures"), h("th", { class: "num" }, "Cost"))), h("tbody", {}, o.today.map((r) => h("tr", {}, h("td", {}, r.context), h("td", {}, r.kind), h("td", { class: "num" }, fmtNum(r.requests)), h("td", { class: "num" }, fmtNum(r.failures)), h("td", { class: "num" }, fmtMoney(r.cost))))))),
      h("section", { class: "panel stack" }, h("h3", {}, "Providers"),
        h("div", { class: "row between" }, "Anthropic Claude", statusBadge(o.integrations.anthropic)),
        h("div", { class: "row between" }, "Google Gemini", statusBadge(o.integrations.gemini)),
        h("div", { class: "row between" }, "OpenAI", statusBadge(o.integrations.openai)),
        h("div", { class: "row between" }, "ElevenLabs", statusBadge(o.integrations.elevenlabs)),
        h("div", { class: "row between" }, "Google Sign-In", statusBadge(o.integrations.googleSignIn)),
        o.elevenlabs ? h("p", { class: "small muted" }, `ElevenLabs plan ${o.elevenlabs.tier}: ${fmtNum(o.elevenlabs.used)} of ${fmtNum(o.elevenlabs.limit)} characters used${o.elevenlabs.resetsAt ? ` · resets ${fmtDate(o.elevenlabs.resetsAt)}` : ""}.`) : null,
        h("p", { class: "small muted" }, `${o.errors24h} application error(s) in the last 24 hours.`),
      ),
    ),
    o.alerts.length ? h("section", { class: "panel" }, h("h3", {}, "Recent security alerts"), h("table", { class: "data" }, h("tbody", {}, o.alerts.map((a) => h("tr", {}, h("td", {}, fmtDateTime(a.created_at)), h("td", {}, a.action), h("td", {}, h("span", { class: a.severity === "critical" ? "badge bad" : "badge warn" }, a.severity))))))) : null,
  ];
}

async function users({ isSuper }) {
  const [list, config] = await Promise.all([api("/api/admin/users"), isSuper ? api("/api/admin/config") : null]);
  const editor = h("div", {});
  const email = h("input", { type: "email", placeholder: "name@gmail.com", required: true });
  const name = h("input", { type: "text", placeholder: "Full name" });
  const role = h("select", {}, h("option", { value: "user" }, "Authorised user"), isSuper ? h("option", { value: "admin" }, "Administrator") : null);
  const comp = h("input", { type: "checkbox", class: "toggle", checked: true });
  const coach = h("input", { type: "checkbox", class: "toggle", checked: true });
  const add = h("section", { class: "panel stack" }, h("h3", {}, "Add a user"), h("p", { class: "small muted", style: { margin: 0 } }, "They sign in with this Google account. No password is created."),
    h("div", { class: "grid-3" }, h("label", { class: "field" }, "Google email", email), h("label", { class: "field" }, "Name", name), h("label", { class: "field" }, "Role", role)),
    h("div", { class: "row" }, h("label", { class: "row small" }, comp, "Neura Companion"), h("label", { class: "row small" }, coach, "Communication Coach"), h("button", { class: "btn primary", onclick: async () => {
      try {
        await api("/api/admin/users", { method: "POST", body: { email: email.value, name: name.value, role: role.value, companionEnabled: comp.checked, coachEnabled: coach.checked } });
        toast("User added. They can sign in now.");
        location.hash = "#/admin/users";
        dispatchEvent(new HashChangeEvent("hashchange"));
      } catch (e) {
        toast(e.message, "bad");
      }
    } }, icon("plus"), "Add user")));

  const patch = async (id, body, msg = "Updated") => {
    try {
      await api(`/api/admin/users/${id}`, { method: "PATCH", body });
      toast(msg);
    } catch (e) {
      toast(e.message, "bad");
    }
  };
  const openLimits = (u) => {
    clear(editor).append(limitEditor(u, config.config.limits, async (changes) => {
      try {
        await api(`/api/admin/users/${u.id}`, { method: "PATCH", body: changes });
        toast(`Limits saved for ${u.name || u.email}`, "good");
        location.hash = "#/admin/users";
        window.dispatchEvent(new HashChangeEvent("hashchange"));
      } catch (e) {
        toast(e.message, "bad");
      }
    }, () => clear(editor)));
    editor.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const hasCustom = (u) => [u.limit_messages, u.limit_voice_chars, u.limit_stt_seconds, u.limit_coach_sessions, u.limit_monthly_usd].some((v) => v != null);

  const rows = list.map((u) => {
    const status = h("select", { "aria-label": `Status for ${u.email}`, disabled: u.role === "super_admin", onchange: (e) => patch(u.id, { status: e.target.value }, e.target.value === "active" ? "Access granted" : `Account ${e.target.value} — signed out everywhere`) }, ["active", "pending", "suspended", "deactivated"].map((s) => h("option", { value: s, selected: u.status === s }, s)));
    const limits = !isSuper
      ? h("span", { class: "small muted" }, "Set by Super Admin")
      : h("div", { class: "stack", style: { gap: "6px", alignItems: "flex-start" } },
          h("button", { class: "btn small", onclick: () => openLimits(u) }, "Edit limits"),
          hasCustom(u) ? h("span", { class: "badge accent", style: { whiteSpace: "nowrap" } }, "Custom limits") : h("span", { class: "tiny" }, "Using defaults"));
    return h("tr", {},
      h("td", { class: "who" }, h("div", {}, h("b", {}, u.name || "—")), h("div", { class: "tiny" }, u.email), u.status === "pending" ? h("span", { class: "badge warn" }, "Requested access") : null),
      h("td", { "data-label": "Role" }, u.role === "super_admin" ? "Super Admin" : isSuper ? h("select", { onchange: (e) => patch(u.id, { role: e.target.value }) }, h("option", { value: "user", selected: u.role === "user" }, "User"), h("option", { value: "admin", selected: u.role === "admin" }, "Admin")) : u.role),
      h("td", { "data-label": "Status" }, status),
      h("td", { "data-label": "Access" }, h("label", { class: "row small" }, h("input", { type: "checkbox", class: "toggle", checked: !!u.companion_enabled, onchange: (e) => patch(u.id, { companionEnabled: e.target.checked }) }), "Companion"), h("label", { class: "row small" }, h("input", { type: "checkbox", class: "toggle", checked: !!u.coach_enabled, onchange: (e) => patch(u.id, { coachEnabled: e.target.checked }) }), "Coach")),
      h("td", { class: "small", "data-label": "Last sign-in" }, u.last_login_at ? fmtDateTime(u.last_login_at) : "Never"),
      h("td", { class: "num small", "data-label": "Usage" }, `${u.messages_today} msgs`, h("br"), `${fmtMoney(u.cost_today)} today`, h("br"), `${fmtMoney(u.cost_month)} month`),
      h("td", { "data-label": "Limits" }, limits),
    );
  });
  return [
    add,
    editor,
    h("section", { class: "panel" }, h("h3", {}, `Users (${list.length})`), h("div", { class: "table-wrap" }, h("table", { class: "data cards" }, h("thead", {}, h("tr", {}, h("th", {}, "User"), h("th", {}, "Role"), h("th", {}, "Status"), h("th", {}, "Access"), h("th", {}, "Last sign-in"), h("th", { class: "num" }, "Usage"), h("th", {}, ""))), h("tbody", {}, rows)))),
    h("p", { class: "tiny" }, "Suspending or deactivating a user signs them out immediately on every device."),
  ];
}

/** Per-user limit editor: empty box = use the app default. Listening is entered in minutes. */
function limitEditor(u, d, onSave, onClose) {
  const charsPerMin = 900; // roughly how many characters Neura speaks per minute
  const mins = (chars) => Math.max(1, Math.round(chars / charsPerMin));
  const rows = [
    { key: "limitMessages", label: "AI messages per day", value: u.limit_messages, def: d.messagesPerDay, used: u.messages_today, unit: "" },
    { key: "limitVoiceChars", label: "Neura speaking per day (characters)", value: u.limit_voice_chars, def: d.voiceCharsPerDay, used: u.voice_chars_today, unit: "chars", hint: (v) => `about ${mins(v)} minutes of speaking` },
    { key: "limitSttSeconds", label: "Listening per day (minutes)", value: u.limit_stt_seconds == null ? null : Math.round(u.limit_stt_seconds / 60), def: Math.round(d.sttSecondsPerDay / 60), used: Math.round((u.stt_seconds_today ?? 0) / 60), unit: "min", toApi: (v) => v * 60 },
    { key: "limitCoachSessions", label: "Coaching sessions per day", value: u.limit_coach_sessions, def: d.coachSessionsPerDay, used: u.coach_sessions_today, unit: "" },
    { key: "limitMonthlyUsd", label: "Personal monthly allowance (USD)", value: u.limit_monthly_usd, def: null, used: u.cost_month, unit: "usd", step: "0.5" },
  ];
  const inputs = rows.map((r) => {
    const hint = h("span", { class: "hint" });
    const input = h("input", { type: "number", min: 0, step: r.step ?? "1", value: r.value ?? "", placeholder: r.def == null ? "No personal cap" : `Default: ${fmtNum(r.def)}` });
    const used = r.unit === "usd" ? `${fmtMoney(r.used ?? 0)} spent this month` : `${fmtNum(r.used ?? 0)}${r.unit === "min" ? " min" : r.unit === "chars" ? " chars" : ""} used today`;
    const refresh = () => {
      const v = input.value === "" ? r.def : Number(input.value);
      const parts = [used];
      if (r.hint && v != null) parts.push(r.hint(v));
      if (input.value === "") parts.push(r.def == null ? "only the app's monthly budget applies" : "using the default");
      hint.textContent = parts.join(" · ");
    };
    input.addEventListener("input", refresh);
    refresh();
    return { r, input, el: h("label", { class: "field" }, r.label, input, hint) };
  });
  const collect = () => {
    const out = {};
    for (const { r, input } of inputs) {
      if (input.value === "") out[r.key] = null;
      else {
        const n = Number(input.value);
        if (!(n >= 0)) throw new Error(`${r.label}: enter 0 or more, or leave it empty for the default.`);
        out[r.key] = r.toApi ? r.toApi(n) : n;
      }
    }
    return out;
  };
  return h("section", { class: "panel stack", style: { borderColor: "var(--accent)" } },
    h("div", { class: "row", style: { justifyContent: "space-between", alignItems: "baseline" } },
      h("h3", { style: { margin: 0 } }, `Limits for ${u.name || u.email}`),
      h("span", { class: "tiny" }, u.email)),
    h("p", { class: "small muted", style: { margin: 0 } }, "Leave a box empty to use the default. Set 0 to block that feature for this person. Changes apply to their next message."),
    h("div", { class: "grid-3" }, inputs.map((i) => i.el)),
    h("div", { class: "row" },
      h("button", { class: "btn primary", onclick: () => { try { onSave(collect()); } catch (e) { toast(e.message, "bad"); } } }, "Save limits"),
      h("button", { class: "btn", onclick: () => { for (const i of inputs) { i.input.value = ""; i.input.dispatchEvent(new Event("input")); } } }, "Reset to defaults"),
      h("button", { class: "btn ghost", onclick: onClose }, "Cancel")),
  );
}

async function usage() {
  const box = h("div", { class: "stack" });
  const load = async (days) => {
    const u = await api(`/api/admin/usage?days=${days}`);
    const byDay = new Map();
    for (const r of u.byDay) byDay.set(r.day, (byDay.get(r.day) ?? 0) + r.cost);
    clear(box).append(
      h("section", { class: "panel" }, h("h3", {}, "Estimated cost per day (USD)"), byDay.size ? barChart({ items: [...byDay.entries()].map(([label, value]) => ({ label, value: Math.round(value * 1000) / 1000 })), unit: " USD" }) : h("p", { class: "muted" }, "No usage yet.")),
      h("section", { class: "panel" }, h("h3", {}, "By model and service"), h("div", { class: "table-wrap" }, h("table", { class: "data" }, h("thead", {}, h("tr", {}, h("th", {}, "Provider"), h("th", {}, "Model"), h("th", {}, "Type"), h("th", { class: "num" }, "Requests"), h("th", { class: "num" }, "Input tokens"), h("th", { class: "num" }, "Output tokens"), h("th", { class: "num" }, "Characters"), h("th", { class: "num" }, "Cost"))), h("tbody", {}, u.byModel.map((r) => h("tr", {}, h("td", {}, r.provider), h("td", {}, r.model), h("td", {}, r.kind), h("td", { class: "num" }, fmtNum(r.requests)), h("td", { class: "num" }, fmtNum(r.input_tokens)), h("td", { class: "num" }, fmtNum(r.output_tokens)), h("td", { class: "num" }, fmtNum(r.characters)), h("td", { class: "num" }, fmtMoney(r.cost)))))))),
      h("section", { class: "panel" }, h("h3", {}, "By user"), h("div", { class: "table-wrap" }, h("table", { class: "data" }, h("thead", {}, h("tr", {}, h("th", {}, "User"), h("th", { class: "num" }, "AI messages"), h("th", { class: "num" }, "Voice characters"), h("th", { class: "num" }, "Companion"), h("th", { class: "num" }, "Coach"), h("th", { class: "num" }, "Total"))), h("tbody", {}, u.byUser.map((r) => h("tr", {}, h("td", {}, r.name || r.email || "system"), h("td", { class: "num" }, fmtNum(r.messages)), h("td", { class: "num" }, fmtNum(r.characters)), h("td", { class: "num" }, fmtMoney(r.companion_cost)), h("td", { class: "num" }, fmtMoney(r.coach_cost)), h("td", { class: "num" }, fmtMoney(r.cost)))))))),
      h("p", { class: "tiny" }, "Costs are estimates from the prices in AI models → Pricing and Limits → Voice pricing. Check your provider dashboards for billed amounts."),
    );
  };
  const seg = h("div", { class: "seg" }, [7, 30, 90].map((d) => h("button", { "aria-pressed": String(d === 30), onclick: (e) => {
    for (const b of seg.children) b.setAttribute("aria-pressed", String(b === e.target));
    load(d);
  } }, `${d} days`)));
  load(30);
  return [seg, box];
}

async function saveConfig(key, value) {
  try {
    await api(`/api/admin/config/${key}`, { method: "PUT", body: { value } });
    toast("Saved");
  } catch (e) {
    toast(e.message, "bad");
  }
}

async function voices({ isSuper }) {
  const { config } = await api("/api/admin/config");
  let catalog = [...config.voices];
  const listBox = h("div");
  const renderCatalog = () => {
    clear(listBox).append(
      catalog.length
        ? h("table", { class: "data" }, h("thead", {}, h("tr", {}, h("th", {}, "Name shown to users"), h("th", {}, "Gender"), h("th", {}, "Voice ID"), h("th", {}))), h("tbody", {}, catalog.map((v, i) => h("tr", {},
            h("td", {}, h("input", { type: "text", value: v.name, onchange: (e) => (catalog[i].name = e.target.value) })),
            h("td", {}, h("select", { onchange: (e) => (catalog[i].gender = e.target.value) }, ["female", "male", "neutral"].map((g) => h("option", { value: g, selected: v.gender === g }, g)))),
            h("td", { class: "tiny" }, v.voiceId),
            h("td", {}, h("button", { class: "btn icon-btn ghost", "aria-label": "Remove voice", onclick: () => {
              catalog.splice(i, 1);
              renderCatalog();
            } }, icon("trash")))))))
        : h("p", { class: "muted" }, "No voices yet. Load your ElevenLabs voices below and add the ones you want to offer."),
    );
  };
  renderCatalog();
  const lib = h("div");
  const ttsMap = h("textarea", { rows: 4 }, JSON.stringify(config.ttsModels, null, 2));
  return [
    h("section", { class: "panel stack" }, h("h3", {}, "Voices offered to users"), h("p", { class: "small muted", style: { margin: 0 } }, "Only add voices you're licensed to use (ElevenLabs' own voices or voices you created or own)."), listBox, isSuper ? h("div", {}, h("button", { class: "btn primary", onclick: () => saveConfig("voices", catalog) }, "Save voice list")) : null),
    h("section", { class: "panel stack" }, h("h3", {}, "Your ElevenLabs voices"), h("button", { class: "btn", onclick: async () => {
      try {
        const r = await api("/api/admin/voices/elevenlabs");
        clear(lib).append(h("table", { class: "data" }, h("tbody", {}, r.voices.map((v) => h("tr", {}, h("td", {}, h("b", {}, v.name), h("div", { class: "tiny" }, [v.gender, v.accent, v.category].filter(Boolean).join(" · "))), h("td", {}, v.previewUrl ? h("audio", { controls: true, preload: "none", src: v.previewUrl, style: { height: "32px" } }) : null), h("td", {}, h("button", { class: "btn small", disabled: catalog.some((c) => c.voiceId === v.voiceId), onclick: (e) => {
          catalog.push({ voiceId: v.voiceId, name: v.name, gender: v.gender, accent: v.accent, description: v.description });
          e.target.disabled = true;
          renderCatalog();
        } }, "Add")))))));
      } catch (e) {
        toast(e.message, "bad");
      }
    } }, "Load my ElevenLabs voices"), lib),
    h("section", { class: "panel stack" }, h("h3", {}, "Voice model per language"), h("p", { class: "small muted", style: { margin: 0 } }, "eleven_flash_v2_5 is the cheapest and fastest and covers English, Hindi, Tamil and Arabic. Malayalam needs eleven_v3 (higher cost)."), ttsMap, isSuper ? h("div", {}, h("button", { class: "btn", onclick: () => {
      try {
        saveConfig("ttsModels", JSON.parse(ttsMap.value));
      } catch {
        toast("That isn't valid JSON.", "bad");
      }
    } }, "Save")) : null),
  ];
}

function jsonEditor(title, key, value, help, isSuper) {
  const ta = h("textarea", { rows: 12, spellcheck: "false", style: { fontFamily: "ui-monospace, monospace", fontSize: "0.85rem" } }, JSON.stringify(value, null, 2));
  return h("section", { class: "panel stack" }, h("h3", {}, title), help ? h("p", { class: "small muted", style: { margin: 0 } }, help) : null, ta, isSuper ? h("div", {}, h("button", { class: "btn", onclick: () => {
    try {
      saveConfig(key, JSON.parse(ta.value));
    } catch {
      toast("That isn't valid JSON.", "bad");
    }
  } }, "Save")) : h("p", { class: "tiny" }, "Only the Super Administrator can change this."));
}

async function models({ isSuper }) {
  const { config, integrations } = await api("/api/admin/config");
  return [
    h("div", { class: "notice" }, `Configured providers: ${["anthropic", "gemini", "openai"].filter((p) => integrations[p]).join(", ") || "none"}. The first configured model in each list is used; the others are automatic fallbacks.`),
    jsonEditor("Model routing", "routing", config.routing, "Slots: companion (everyday chat), companionDeep (complex questions), coach (lessons), assessment (scoring), utility (summaries & memory). Cheapest sensible default: claude-haiku-5-5.", isSuper),
    jsonEditor("Pricing (USD per 1M tokens)", "pricing", config.pricing, "Used only for cost estimates on the dashboard.", isSuper),
  ];
}

async function limits({ isSuper }) {
  const { config } = await api("/api/admin/config");
  const l = config.limits;
  const field = (key, label, step = 1) => h("label", { class: "field" }, label, h("input", { type: "number", min: 0, step, value: l[key] ?? "", "data-key": key }));
  const form = h("div", { class: "grid-3" }, field("messagesPerDay", "AI messages per user per day"), field("voiceCharsPerDay", "Voice characters per user per day"), field("sttSecondsPerDay", "Listening seconds per user per day"), field("coachSessionsPerDay", "Coaching sessions per user per day"), field("monthlyBudgetUsd", "Monthly application budget (USD)", 0.5), field("warnAtPercent", "Warn at (% of a limit)"));
  return [
    h("section", { class: "panel stack" }, h("h3", {}, "Default limits"), h("p", { class: "small muted", style: { margin: 0 } }, "Applied server-side before every paid request. Individual users can have their own limits (Users & access)."), form, isSuper ? h("div", {}, h("button", { class: "btn primary", onclick: () => {
      const v = { ...l };
      for (const inp of form.querySelectorAll("input")) v[inp.dataset.key] = inp.value === "" ? null : Number(inp.value);
      saveConfig("limits", v);
    } }, "Save limits")) : null),
    jsonEditor("Features", "features", config.features, "liveSearch: allow web search for current-events questions (billed per search). accessRequests: unknown Google accounts appear as pending requests. maxSpokenReplyChars caps each spoken sentence chunk.", isSuper),
    jsonEditor("Voice & search pricing", "voicePricing", config.voicePricing, "Set ttsPer1kChars to your ElevenLabs plan's effective price per 1,000 characters.", isSuper),
  ];
}

async function prompts({ isSuper }) {
  const p = await api("/api/admin/prompts");
  return ["companion", "coach"].map((ctx) => {
    const versions = p.versions.filter((v) => v.context === ctx);
    const active = versions.find((v) => v.active);
    const ta = h("textarea", { rows: 14, style: { fontSize: "0.86rem" } }, active?.content ?? p.defaults[ctx]);
    const note = h("input", { type: "text", placeholder: "What changed?" });
    return h("section", { class: "panel stack" },
      h("div", { class: "row between" }, h("h3", { style: { margin: 0 } }, ctx === "companion" ? "Neura Companion personality" : "Communication Coach personality"), h("span", { class: "badge accent" }, active ? `Version ${active.version} active` : "Built-in default active")),
      ta,
      isSuper ? h("div", { class: "row" }, note, h("button", { class: "btn primary", onclick: async () => {
        try {
          await api("/api/admin/prompts", { method: "POST", body: { context: ctx, content: ta.value, note: note.value, activate: true } });
          toast("New version published");
          dispatchEvent(new HashChangeEvent("hashchange"));
        } catch (e) {
          toast(e.message, "bad");
        }
      } }, "Publish as new version"), active ? h("button", { class: "btn ghost", onclick: async () => {
        await api(`/api/admin/prompts/default/${ctx}`, { method: "POST" });
        toast("Built-in default restored");
        dispatchEvent(new HashChangeEvent("hashchange"));
      } }, "Use built-in default") : null) : null,
      versions.length ? h("details", {}, h("summary", { class: "small" }, `Version history (${versions.length})`), h("table", { class: "data" }, h("tbody", {}, versions.map((v) => h("tr", {}, h("td", {}, `v${v.version}`), h("td", { class: "small" }, v.note || "—"), h("td", { class: "small" }, fmtDateTime(v.created_at)), h("td", {}, v.active ? h("span", { class: "badge good" }, "active") : isSuper ? h("button", { class: "btn small", onclick: async () => {
        await api(`/api/admin/prompts/${v.id}/activate`, { method: "POST" });
        toast(`Version ${v.version} activated`);
        dispatchEvent(new HashChangeEvent("hashchange"));
      } }, "Activate") : null)))))) : null,
    );
  });
}

async function security() {
  const [log, errors] = await Promise.all([api("/api/admin/audit"), api("/api/admin/errors")]);
  return [
    h("section", { class: "panel" }, h("h3", {}, "Authentication & security events"), h("div", { class: "table-wrap" }, h("table", { class: "data" }, h("thead", {}, h("tr", {}, h("th", {}, "Time"), h("th", {}, "Event"), h("th", {}, "By"), h("th", {}, "User"), h("th", {}, "IP"), h("th", {}, "Level"))), h("tbody", {}, log.map((a) => h("tr", {}, h("td", { class: "small" }, fmtDateTime(a.created_at)), h("td", {}, a.action), h("td", { class: "small" }, a.actor ?? "—"), h("td", { class: "small" }, a.target ?? (JSON.parse(a.details || "{}").email ?? "—")), h("td", { class: "small" }, a.ip ?? "—"), h("td", {}, h("span", { class: a.severity === "info" ? "badge" : a.severity === "critical" ? "badge bad" : "badge warn" }, a.severity)))))))),
    h("section", { class: "panel" }, h("h3", {}, "Application errors"), errors.length ? h("div", { class: "table-wrap" }, h("table", { class: "data" }, h("tbody", {}, errors.map((e) => h("tr", {}, h("td", { class: "small" }, fmtDateTime(e.created_at)), h("td", { class: "small" }, e.source), h("td", { class: "small" }, e.message)))))) : h("p", { class: "muted" }, "No errors recorded.")),
  ];
}

async function health() {
  const s = await api("/api/admin/health");
  return h("section", { class: "panel stack" }, h("h3", {}, "System health"),
    h("div", { class: "row between" }, "Database (Cloudflare D1)", h("span", { class: s.database === "ok" ? "badge good" : "badge bad" }, s.database === "ok" ? `OK · ${s.databaseLatencyMs} ms` : s.database)),
    ...Object.entries(s.integrations).map(([k, v]) => h("div", { class: "row between" }, k, statusBadge(v))),
    h("p", { class: "tiny" }, `Environment: ${s.environment} · checked ${fmtDateTime(s.time)}`));
}
