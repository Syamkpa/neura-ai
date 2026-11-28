import { h, icon, toast } from "../ui.js";
import { canInstall, promptInstall, isIOS, isStandalone, onInstallChange } from "../pwa.js";

/** How to put Neura on a phone's home screen. Works without any app store. */
export async function render({ onLeave }) {
  const action = h("div");
  const refresh = () => {
    action.replaceChildren();
    if (isStandalone()) {
      action.append(h("div", { class: "notice good" }, "You're using the installed Neura app."));
    } else if (canInstall() && !isIOS()) {
      action.append(h("button", { class: "btn primary", onclick: async () => {
        const r = await promptInstall();
        if (r === "installed") toast("Neura is on your home screen", "good");
      } }, icon("install"), "Install Neura app"));
    }
  };
  refresh();
  onLeave(onInstallChange(refresh));

  const content = h(
    "div",
    { class: "stack", style: { maxWidth: "640px" } },
    h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "Neura on your phone"), h("p", {}, "Add Neura to your home screen. It opens full-screen like a normal app, with your microphone and voice."))),
    action,
    h("section", { class: "panel stack" },
      h("h3", { style: { margin: 0 } }, "iPhone or iPad (Safari)"),
      h("ol", { class: "ios-steps" },
        h("li", {}, "Open this page in Safari."),
        h("li", {}, "Tap the Share button (the square with an arrow pointing up)."),
        h("li", {}, "Scroll down and tap Add to Home Screen, then Add."),
        h("li", {}, "Open Neura from your home screen and sign in once."),
      ),
    ),
    h("section", { class: "panel stack" },
      h("h3", { style: { margin: 0 } }, "Android (Chrome)"),
      h("ol", { class: "ios-steps" },
        h("li", {}, "Tap Install Neura app above, or open Chrome's ⋮ menu and tap Install app (or Add to Home screen)."),
        h("li", {}, "Open Neura from your home screen and sign in once."),
      ),
    ),
    h("p", { class: "small muted" }, "The first time you talk, your phone asks for microphone permission — tap Allow. Updates arrive automatically; there's nothing to download from an app store."),
  );
  return { content };
}
