// Applies the saved theme before first paint (kept as a file so the CSP can forbid inline scripts).
// No saved choice yet = follow the device (System).
try {
  var t = localStorage.getItem("neura.theme") || "system";
  var dark = t === "dark" || (t === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
} catch (e) {}
