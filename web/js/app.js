// Neura AI web app — router, app shell and sign-in.
import { api, session, setUnauthorizedHandler, API_BASE, ApiError } from "./api.js";
import { h, clear, icon, toast, fmtDateTime } from "./ui.js";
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

// "System" theme follows the device live.
matchMedia("(prefers-color-scheme: light)").addEventListener?.("change", () => {
  let t = "system";
  try {
    t = localStorage.getItem("neura.theme") || "system";
  } catch {
    /* ignore */
  }
  if (t === "system") {
    applyTheme("system");
    dispatchEvent(new Event("neura:theme"));
  }
});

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

/* ───────────── App shell: collapsible sidebar (computers) / drawer (phones) ───────────── */

const recent = { list: null, loading: null };

/** Recent Companion conversations for the sidebar (cached; refreshed on each page change). */
export function refreshRecent() {
  if (!store.me?.user.companionEnabled) return Promise.resolve([]);
  recent.loading ??= api("/api/companion/conversations")
    .then((l) => (recent.list = l))
    .catch(() => recent.list ?? [])
    .finally(() => (recent.loading = null));
  return recent.loading;
}

function sidebarCollapsed() {
  try {
    return localStorage.getItem("neura.sidebar") === "collapsed";
  } catch {
    return false;
  }
}

export function toggleTheme() {
  const dark = document.documentElement.dataset.theme !== "light";
  const theme = dark ? "light" : "dark";
  applyTheme(theme);
  if (store.me) {
    store.me.prefs.theme = theme;
    api("/api/me/prefs", { method: "PUT", body: { theme } }).catch(() => {});
  }
  dispatchEvent(new Event("neura:theme"));
}

/** Small icon button that flips light/dark (Settings still offers System). */
export function themeButton(extraClass = "") {
  const btn = h("button", { class: `icon-btn btn ghost theme-btn ${extraClass}`, type: "button", onclick: toggleTheme });
  const paint = () => {
    const dark = document.documentElement.dataset.theme !== "light";
    btn.replaceChildren(icon(dark ? "sun" : "moon"));
    btn.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
    btn.dataset.tip = dark ? "Light mode" : "Dark mode";
  };
  paint();
  addEventListener("neura:theme", paint);
  onLeave(() => removeEventListener("neura:theme", paint));
  return btn;
}

function shell(active, content, { full = false } = {}) {
  const u = store.me.user;
  const shellEl = h("div", { class: `shell${sidebarCollapsed() ? " collapsed" : ""}` });
  const link = (href, key, label, ic, cls = "") =>
    h("a", { href, class: `nav-item ${cls}`, "aria-current": active === key ? "page" : null, "data-tip": label }, icon(ic), h("span", { class: "lbl" }, label));

  const closeDrawer = () => shellEl.classList.remove("drawer-open");
  const openDrawer = () => {
    shellEl.classList.add("drawer-open");
    sidebar.querySelector("a, button")?.focus();
  };

  // Recent conversations (Companion) with search and delete.
  const recentList = h("div", { class: "recent-list" });
  const search = h("input", { type: "search", class: "recent-search", placeholder: "Search conversations", "aria-label": "Search conversations", hidden: true });
  const paintRecent = () => {
    const list = recent.list ?? [];
    const q = search.value.trim().toLowerCase();
    const shown = (q ? list.filter((c) => (c.title || "").toLowerCase().includes(q)) : list).slice(0, q ? 30 : 8);
    const currentId = location.hash.match(/^#\/companion\/([\w-]+)/)?.[1];
    recentList.replaceChildren(
      ...(shown.length
        ? shown.map((c) =>
            h("div", { class: `recent-item${c.id === currentId ? " current" : ""}` },
              h("a", { href: `#/companion/${c.id}`, title: c.title }, icon("chat"), h("span", { class: "rt" }, h("span", { class: "t" }, c.title || "Conversation"), h("span", { class: "d" }, fmtDateTime(c.updated_at)))),
              h("button", { class: "recent-del", type: "button", "aria-label": `Delete “${c.title}”`, title: "Delete conversation", onclick: async () => {
                if (!confirm("Delete this conversation?")) return;
                try {
                  await api(`/api/companion/conversations/${c.id}`, { method: "DELETE" });
                  recent.list = (recent.list ?? []).filter((x) => x.id !== c.id);
                  paintRecent();
                  toast("Conversation deleted");
                  if (c.id === currentId) navigate("#/companion");
                } catch (err) {
                  toast(err.message, "bad");
                }
              } }, icon("trash")),
            ),
          )
        : [h("p", { class: "recent-empty" }, recent.list == null ? "Loading…" : q ? "No matching conversations." : "No conversations yet.")]),
    );
  };
  search.addEventListener("input", paintRecent);
  const recentBox = u.companionEnabled
    ? h("section", { class: "recent", "aria-label": "Recent conversations" },
        h("div", { class: "recent-head" }, h("span", {}, "Recent conversations"), h("button", { class: "recent-search-btn", type: "button", "aria-label": "Search conversations", onclick: () => {
          search.hidden = !search.hidden;
          if (!search.hidden) search.focus();
          else {
            search.value = "";
            paintRecent();
          }
        } }, icon("search"))),
        search,
        recentList,
      )
    : null;
  if (recentBox) {
    paintRecent();
    refreshRecent().then(paintRecent);
    const onRecent = () => refreshRecent().then(paintRecent);
    addEventListener("neura:recent", onRecent);
    onLeave(() => removeEventListener("neura:recent", onRecent));
  }

  const collapseBtn = h("button", { class: "sb-collapse", type: "button", onclick: () => {
    const c = !shellEl.classList.contains("collapsed");
    shellEl.classList.toggle("collapsed", c);
    collapseBtn.replaceChildren(icon(c ? "expandSide" : "collapse"));
    collapseBtn.setAttribute("aria-label", c ? "Expand sidebar" : "Collapse sidebar");
    collapseBtn.dataset.tip = c ? "Expand" : "Collapse";
    try {
      localStorage.setItem("neura.sidebar", c ? "collapsed" : "open");
    } catch {
      /* ignore */
    }
    dispatchEvent(new Event("resize"));
  } }, icon(sidebarCollapsed() ? "expandSide" : "collapse"));
  collapseBtn.setAttribute("aria-label", sidebarCollapsed() ? "Expand sidebar" : "Collapse sidebar");
  collapseBtn.dataset.tip = sidebarCollapsed() ? "Expand" : "Collapse";

  const install = canInstall()
    ? h("button", { class: "nav-item install-item", type: "button", "data-tip": "Install app", onclick: async () => {
        const r = await promptInstall();
        if (r === "ios") navigate("#/install");
      } }, icon("install"), h("span", { class: "lbl" }, "Install Neura app"))
    : null;

  const sidebar = h(
    "aside",
    { class: "sidebar", id: "sidebar", "aria-label": "Navigation" },
    h("div", { class: "sb-head" },
      h("a", { class: "brand", href: "#/", "aria-label": "Neura AI home" }, h("span", { class: "orb-dot", "aria-hidden": "true" }), h("span", { class: "brand-txt" }, h("b", {}, "Neura AI"), h("small", {}, "Developed by Syam"))),
      collapseBtn,
      h("button", { class: "sb-close", type: "button", "aria-label": "Close menu", onclick: closeDrawer }, icon("close")),
    ),
    u.companionEnabled
      ? h("a", { class: "btn primary sb-new", href: "#/companion", "data-tip": "New conversation", onclick: (e) => {
          if (location.hash === "#/companion") {
            e.preventDefault();
            navigate("#/companion");
          }
        } }, icon("plus"), h("span", { class: "lbl" }, "New conversation"))
      : null,
    h("nav", { class: "sb-nav", "aria-label": "Main" },
      link("#/", "home", "Home", "home"),
      u.companionEnabled ? link("#/companion", "companion", "Neura Companion", "chat") : null,
      u.coachEnabled ? link("#/coach", "coach", "Communication Coach", "wave") : null,
      link("#/history", "history", "Conversation History", "history"),
      u.coachEnabled ? link("#/progress", "progress", "My Progress", "progress") : null,
    ),
    recentBox,
    h("div", { class: "sb-spacer" }),
    h("nav", { class: "sb-nav sb-foot", "aria-label": "Account" },
      link("#/settings", "settings", "Settings", "settings"),
      link("#/profile", "profile", "Profile", "user"),
      isAdmin() ? link("#/admin", "admin", "Administration", "shield") : null,
      link("#/about", "about", "About", "info"),
      install,
      h("button", { class: "nav-item signout", type: "button", "data-tip": "Sign out", onclick: signOut }, icon("logout"), h("span", { class: "lbl" }, "Sign out")),
    ),
    h("div", { class: "sb-credit" }, "Developed by ", h("b", {}, "Syam")),
  );
  sidebar.addEventListener("click", (e) => {
    if (e.target.closest("a[href]") && shellEl.classList.contains("drawer-open")) closeDrawer();
  });

  // Phones: compact header with the menu button (conversation screens have their own header).
  const mobileBar = full
    ? null
    : h("header", { class: "mobile-bar" },
        h("button", { class: "icon-btn btn ghost", type: "button", "aria-label": "Open menu", onclick: openDrawer }, icon("menu")),
        h("a", { class: "brand", href: "#/" }, h("span", { class: "orb-dot", "aria-hidden": "true" }), h("b", {}, "Neura AI")),
        themeButton(),
      );
  const scrim = h("div", { class: "scrim", "aria-hidden": "true", onclick: closeDrawer });
  const onMenu = () => openDrawer();
  const onKey = (e) => e.key === "Escape" && shellEl.classList.contains("drawer-open") && closeDrawer();
  addEventListener("neura:menu", onMenu);
  addEventListener("keydown", onKey);
  onLeave(() => {
    removeEventListener("neura:menu", onMenu);
    removeEventListener("keydown", onKey);
  });

  const main = h("main", { class: "main", id: "main", tabindex: "-1" }, mobileBar, h("div", { class: full ? "page full" : "page" }, content));
  shellEl.append(sidebar, scrim, main);
  return shellEl;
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
