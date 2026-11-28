// Phone app support: offline-ready shell (service worker) and "Install app".
// Android/Chrome/Edge offer a real install prompt; iPhone/iPad need Share → Add to Home Screen.

let deferredPrompt = null;
const listeners = new Set();

export const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const isPhoneSized = () => matchMedia("(max-width: 860px)").matches;

/** True when we can show an install option on this device. */
export function canInstall() {
  if (isStandalone()) return false;
  return !!deferredPrompt || isIOS();
}

/** Opens the browser's install prompt. Returns "ios" when the person has to use Share → Add to Home Screen. */
export async function promptInstall() {
  if (deferredPrompt) {
    const p = deferredPrompt;
    deferredPrompt = null;
    p.prompt();
    const choice = await p.userChoice.catch(() => null);
    notify();
    return choice?.outcome === "accepted" ? "installed" : "dismissed";
  }
  return isIOS() ? "ios" : "unavailable";
}

export function onInstallChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify() {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      /* ignore */
    }
  }
}

addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault(); // we show our own button instead of the mini-infobar
  deferredPrompt = e;
  notify();
});
addEventListener("appinstalled", () => {
  deferredPrompt = null;
  notify();
});

// Service worker: only on https (or localhost for testing).
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js", { scope: "./" }).catch(() => {
      /* the app still works without it */
    });
  });
}
