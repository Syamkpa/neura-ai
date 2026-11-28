// Applies the saved theme before first paint (kept as a file so the CSP can forbid inline scripts).
try {
  var t = localStorage.getItem("neura.theme");
  if (t === "light" || (t === "system" && matchMedia("(prefers-color-scheme: light)").matches)) document.documentElement.dataset.theme = "light";
} catch (e) {}
