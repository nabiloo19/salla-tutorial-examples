// Announcement Bar: an App Snippet. Salla adds it to every page of the store, on any theme.
// It reads the merchant's settings with salla.config.get("app.<setting id>") and shows the
// message in a bar at the top of the page. salla.onReady waits until the store's SDK is ready.
salla.onReady(function () {
  var enabled = salla.config.get("app.bar_enabled");
  // A switch that is off reaches the store as "" (an empty string), not false
  if (!enabled || enabled === "false") return;

  var message = salla.config.get("app.bar_message");
  // Multi-language fields can arrive as { ar: "...", en: "..." }
  if (message && typeof message === "object") {
    var lang = document.documentElement.lang === "en" ? "en" : "ar";
    message = message[lang] || message.ar || message.en;
  }
  if (!message) return;

  if (document.getElementById("hello-announcement")) return; // never render twice

  var bar = document.createElement("div");
  bar.id = "hello-announcement";
  // textContent, not innerHTML: the message is shown as plain text, so it can't inject HTML.
  bar.textContent = message;
  bar.style.cssText =
    "background:" + (salla.config.get("app.bar_color") || "#004d5a") +
    ";color:#fff;text-align:center;padding:10px 16px;font-size:14px;font-weight:600";
  document.body.prepend(bar);
});
