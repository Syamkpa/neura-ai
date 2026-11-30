// Neura AI service worker.
// Network-first: when online you always get the newest version straight from GitHub Pages;
// the cached copy is only used when the phone is offline, so updates never get "stuck".
// API calls (Cloudflare Worker) and Google sign-in are never cached.

const CACHE = "neura-shell-v4";
const SHELL = [
  "./",
  "index.html",
  "config.js",
  "css/app.css",
  "js/app.js",
  "js/api.js",
  "js/ui.js",
  "js/orb.js",
  "js/chat.js",
  "js/pwa.js",
  "js/version.js",
  "js/theme-init.js",
  "assets/icon.svg",
  "assets/icon-192.png",
  "manifest.webmanifest",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(SHELL))
      .catch(() => {}) // a missing file must not block installation
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // API, Google, fonts: straight to the network
  if (!url.pathname.startsWith(new URL("./", self.registration.scope).pathname)) return;

  // Always check GitHub Pages for a newer copy (cheap "not modified" answer when nothing changed),
  // so a new design or fix shows on the next open instead of after the browser's 10-minute cache.
  const fresh = req.mode === "navigate" ? req : new Request(req, { cache: "no-cache" });
  event.respondWith(
    fetch(fresh)
      .then((res) => {
        if (res.ok && res.type === "basic") {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(async () => {
        const hit = await caches.match(req, { ignoreSearch: true });
        if (hit) return hit;
        if (req.mode === "navigate") return (await caches.match("index.html")) ?? Response.error();
        return Response.error();
      }),
  );
});
