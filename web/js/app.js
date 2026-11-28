// Neura AI web app — router, app shell and sign-in.
import { api, session, setUnauthorizedHandler, API_BASE, ApiError } from "./api.js";
import { h, clear, icon, toast } from "./ui.js";
import { Orb } from "./orb.js";
import { canInstall, promptInstall } from "./pwa.js";

export const store = { me: null, publicConfig: null };
const app = document.getElementById("app");
let cleanup = [];

export function onLeave(fn) {
  cleanup.push(fn);
}

export function navigate(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

export function applyTheme(theme) {
  const light = theme === "light" || (theme === "system" && matchMedia("(prefers-color-scheme: light)").matches);
  document.documentElement.dataset.theme = light ? "light" : "dark";
  try {
    localStorage.setItem("neura.theme", theme);
  } catch {
    /* ignore */
  }
}

setUnauthorizedHandler((message) => {
  session.clear();
  store.me = null;
  if (!location.hash.startsWith("#/login")) {
    toast(message || "Please sign in again.");
    navigate("#/login");
  }
});

export async function loadMe() {
  store.me = await api("/api/me");
  applyTheme(store.me.prefs.theme);
  return store.me;
}

const isAdmin = () => ["super_admin", "admin"].includes(store.me?.user.role);

function shell(active, content, { full = false } = {}) {
  const u = store.me.user;
  const link = (href, key, label, ic, extra = "") =>
    h("a", { href, "aria-current": active === key ? "page" : null, class: extra }, icon(ic), h("span", {}, label));
  const nav = h(
    "nav",
    { class: "nav", "aria-label": "Main" },
    link("#/", "home", "Home", "home"),
    u.companionEnabled ? link("#/companion", "companion", "Companion", "companion") : null,
    u.coachEnabled ? link("#/coach", "coach", "Coach", "coach") : null,
    link("#/history", "history", "History", "history", "hide-sm"),
    u.coachEnabled ? link("#/progress", "progress", "My progress", "progress") : null,
    link("#/settings", "settings", "Settings", "settings", "hide-phone"),
    link("#/profile", "profile", "Profile", "user", "hide-sm"),
    isAdmin() ? link("#/admin", "admin", "Administration", "shield", "hide-sm") : null,
    link("#/about", "about", "About", "info", "hide-sm"),
    // Phones: the bottom bar has room for 5 items, so the rest live behind "More".
    h("button", { class: `more-btn${["history", "settings", "profile", "admin", "about"].includes(active) ? " current" : ""}`, type: "button", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: (e) => openMoreSheet(e.currentTarget) }, icon("more"), h("span", {}, "More")),
  );
  const rail = h(
    "aside",
    { class: "rail" },
    h("a", { class: "wordmark", href: "#/" }, h("span", { class: "dot", "aria-hidden": "true" }), "Neura AI"),
    nav,
    h("div", { class: "spacer" }),
    h("button", { class: "btn ghost small", onclick: signOut, style: { justifyContent: "flex-start" } }, icon("logout"), "Sign out"),
    h("div", { class: "credit" }, "Developed by Syam"),
  );
  const main = h("main", { class: "main", id: "main" }, h("div", { class: full ? "page full" : "page" }, content));
  return h("div", { class: "shell" }, rail, main);
}

/** Bottom sheet for phones: History, Settings, Profile, Administration, Install app, Sign out. */
function openMoreSheet(trigger) {
  const u = store.me.user;
  trigger?.setAttribute("aria-expanded", "true");
  const close = () => {
    backdrop.remove();
    removeEventListener("keydown", onKey);
    removeEventListener("hashchange", close);
    trigger?.setAttribute("aria-expanded", "false");
    trigger?.focus();
  };
  const onKey = (e) => e.key === "Escape" && close();
  const item = (href, ic, label) => h("a", { href, onclick: close }, icon(ic), label);
  const install = canInstall()
    ? h("button", { class: "item", type: "button", onclick: async () => {
        const r = await promptInstall();
        close();
        if (r === "ios") navigate("#/install");
      } }, icon("install"), "Install Neura app")
    : null;
  const sheet = h(
    "div",
    { class: "more-sheet", role: "dialog", "aria-modal": "true", "aria-label": "More" },
    h("div", { class: "grab", "aria-hidden": "true" }),
    h("div", { class: "who" }, u.picture ? h("img", { src: u.picture, alt: "", referrerpolicy: "no-referrer" }) : null, h("div", { style: { minWidth: 0 } }, h("b", {}, u.name || "Signed in"), h("div", { class: "em" }, u.email))),
    item("#/history", "history", "Conversation history"),
    item("#/settings", "settings", "Settings"),
    item("#/profile", "user", "Profile & my data"),
    isAdmin() ? item("#/admin", "shield", "Administration") : null,
    item("#/about", "info", "About Neura"),
    install,
    h("button", { class: "item danger", type: "button", onclick: () => { close(); signOut(); } }, icon("logout"), "Sign out"),
    h("div", { class: "credit" }, "Neura AI · Developed by Syam"),
  );
  const backdrop = h("div", { class: "sheet-backdrop", onclick: (e) => e.target === backdrop && close() }, sheet);
  document.body.append(backdrop);
  addEventListener("keydown", onKey);
  addEventListener("hashchange", close);
  sheet.querySelector("a, button")?.focus();
}

export async function signOut() {
  try {
    await api("/api/auth/logout", { method: "POST" });
  } catch {
    /* ignore */
  }
  session.clear();
  store.me = null;
  try {
    window.google?.accounts?.id?.disableAutoSelect();
  } catch {
    /* ignore */
  }
  navigate("#/login");
}

/* ───────────── Login ───────────── */

function loadGoogleScript() {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.id) return resolve();
    const sc = document.createElement("script");
    sc.src = "https://accounts.google.com/gsi/client";
    sc.async = true;
    sc.onload = resolve;
    sc.onerror = () => reject(new Error("Couldn't load Google Sign-In."));
    document.head.append(sc);
  });
}

async function loginView() {
  const status = h("div", { class: "small muted", role: "status" });
  const btnHost = h("div", { class: "gbtn" });
  const devBox = h("div");
  const canvas = h("canvas", { "aria-hidden": "true" });
  const view = h(
    "div",
    { class: "login" },
    h("section", { class: "stage" }, canvas, h("div", { class: "lockup" }, h("h1", {}, "Neura AI"), h("p", { class: "tag" }, "Intelligence That Understands You."))),
    h(
      "section",
      { class: "side" },
      h("h2", {}, "Sign in"),
      h("p", { class: "muted" }, "Use the Google account your administrator approved."),
      btnHost,
      status,
      devBox,
      h("p", { class: "private" }, "Private application — authorised users only. Your Google password is never shared with Neura AI."),
      h("p", { class: "tiny" }, "Developed by Syam"),
    ),
  );
  clear(app).append(view);
  const orb = new Orb(canvas, { getLevel: () => 0.02 + Math.sin(Date.now() / 900) * 0.01 });
  onLeave(() => orb.destroy());

  if (!API_BASE || API_BASE.includes("YOUR-SUBDOMAIN")) {
    status.replaceChildren(h("div", { class: "notice warn" }, "This copy of Neura AI isn't connected to its server yet. Set apiBase in config.js (see SETUP.md)."));
    return;
  }
  try {
    store.publicConfig = await api("/api/public");
  } catch (err) {
    status.replaceChildren(h("div", { class: "notice bad" }, err.message));
    return;
  }
  const pc = store.publicConfig;
  const finish = async (token) => {
    session.set(token);
    await loadMe();
    navigate("#/");
  };
  if (pc.devLogin) {
    const email = h("input", { type: "email", placeholder: "email for local testing", "aria-label": "Email" });
    devBox.append(
      h("div", { class: "notice", style: { marginTop: "16px" } }, h("b", {}, "Development sign-in"), h("div", { class: "row", style: { marginTop: "8px" } }, email, h("button", { class: "btn small", onclick: async () => {
        try {
          const r = await api("/api/auth/dev", { method: "POST", body: { email: email.value } });
          await finish(r.token);
        } catch (e) {
          toast(e.message, "bad");
        }
      } }, "Sign in"))),
    );
  }
  if (!pc.googleClientId || pc.googleClientId.startsWith("REPLACE")) {
    status.replaceChildren(h("div", { class: "notice warn" }, "Google Sign-In isn't configured yet (GOOGLE_CLIENT_ID)."));
    return;
  }
  try {
    await loadGoogleScript();
    window.google.accounts.id.initialize({
      client_id: pc.googleClientId,
      ux_mode: "popup",
      auto_select: false,
      cancel_on_tap_outside: true,
      callback: async ({ credential }) => {
        status.replaceChildren(h("span", { class: "spinner" }), " Signing you in…");
        try {
          const r = await api("/api/auth/google", { method: "POST", body: { credential } });
          await finish(r.token);
        } catch (err) {
          status.replaceChildren(h("div", { class: err.code === "pending" || err.code === "not_authorized" ? "notice warn" : "notice bad" }, err.message));
        }
      },
    });
    const dark = document.documentElement.dataset.theme !== "light";
    window.google.accounts.id.renderButton(btnHost, { theme: dark ? "filled_black" : "outline", size: "large", shape: "pill", text: "signin_with", width: 300 });
  } catch (err) {
    status.replaceChildren(h("div", { class: "notice bad" }, err.message));
  }
}

/* ───────────── Router ───────────── */

const ROUTES = [
  [/^#\/?$/, () => import("./views/home.js"), "home"],
  [/^#\/companion(?:\/([\w-]+))?$/, () => import("./views/companion.js"), "companion"],
  [/^#\/coach\/session\/([\w-]+)$/, () => import("./views/coach-session.js"), "coach"],
  [/^#\/coach$/, () => import("./views/coach.js"), "coach"],
  [/^#\/progress$/, () => import("./views/progress.js"), "progress"],
  [/^#\/report\/([\w-]+)$/, () => import("./views/report.js"), "progress"],
  [/^#\/history$/, () => import("./views/history.js"), "history"],
  [/^#\/settings$/, () => import("./views/settings.js"), "settings"],
  [/^#\/profile$/, () => import("./views/profile.js"), "profile"],
  [/^#\/admin(?:\/(\w+))?$/, () => import("./views/admin.js"), "admin"],
  [/^#\/install$/, () => import("./views/install.js"), "install"],
  [/^#\/about$/, () => import("./views/about.js"), "about"],
];

async function route() {
  for (const fn of cleanup) {
    try {
      fn();
    } catch {
      /* ignore */
    }
  }
  cleanup = [];
  const hash = location.hash || "#/";
  if (hash.startsWith("#/login")) return loginView();
  if (!session.token) return navigate("#/login");
  try {
    if (!store.me) await loadMe();
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return;
    clear(app).append(h("div", { class: "page" }, h("div", { class: "notice bad" }, err.message), h("p", {}, h("button", { class: "btn", onclick: () => location.reload() }, "Try again"))));
    return;
  }
  for (const [re, load, key] of ROUTES) {
    const m = hash.split("?")[0].match(re);
    if (!m) continue;
    try {
      const mod = await load();
      const { content, full } = await mod.render({ params: m.slice(1), store, navigate, onLeave });
      clear(app).append(shell(key, content, { full }));
      document.getElementById("main")?.focus?.();
      mod.mounted?.();
    } catch (err) {
      console.error(err);
      clear(app).append(shell(key, h("div", { class: "notice bad" }, err.message || "This page couldn't load.")));
    }
    return;
  }
  navigate("#/");
}

addEventListener("hashchange", route);
addEventListener("neura:cut", () => toast("That answer was long and got cut short. Type or say “continue” to get the rest."));
route();
