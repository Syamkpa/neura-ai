import { h } from "../ui.js";
import { APP } from "../version.js";

/** About this app: version, release date, developer and a short description. */
export async function render() {
  const date = new Date(`${APP.released}T12:00:00`);
  const released = date.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
  const row = (label, value) => h("div", { class: "about-row" }, h("span", {}, label), h("b", {}, value));

  const content = h(
    "div",
    { class: "about" },
    h("section", { class: "panel about-card" },
      h("img", { src: "assets/icon-192.png", alt: "", class: "about-icon" }),
      h("h1", {}, APP.name),
      h("p", { class: "about-tag" }, APP.tagline),
      h("p", { class: "about-brief" },
        "A private voice assistant with two parts: ",
        h("b", {}, "Neura Companion"), " for answers and support, and ",
        h("b", {}, "Communication Coach"), " for speaking practice with daily scores."),
      h("div", { class: "about-rows" },
        row("Version", APP.version),
        row("Released", released),
        row("Developer", APP.developer),
      ),
      h("p", { class: "tiny" }, `© ${date.getFullYear()} ${APP.developer}. All rights reserved.`),
      h("p", { class: "tiny" }, h("a", { href: "privacy.html", target: "_blank", rel: "noopener" }, "Privacy policy")),
    ),
  );
  return { content };
}
