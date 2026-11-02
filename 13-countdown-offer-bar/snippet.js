(function () {
  // Countdown Offer Bar: an App Snippet that shows the merchant's limited-time offer at the top of
  // every store page, with a live countdown, until the offer ends.
  // Everything comes from the merchant's app settings, read with salla.config.get("app.<setting id>"):
  //   offer_enabled, offer_text, offer_ends_at, offer_color and offer_link.
  // The countdown is Salla's own <salla-count-down> web component, so it looks native on any theme.
  var BAR_ID = "cob-offer-bar";

  function lang() {
    return document.documentElement.lang === "en" ? "en" : "ar";
  }

  function text(value) {
    // Multi-language fields can arrive as { ar: "...", en: "..." }.
    if (value && typeof value === "object") return value[lang()] || value.ar || value.en || "";
    return value || "";
  }

  // A switch setting can reach the store as true, "true", 1 or "1", depending on how it was saved.
  function enabled(value) {
    return value === true || value === "true" || value === 1 || value === "1";
  }

  // salla-count-down reads "YYYY-MM-DD HH:mm:ss" as Saudi time (UTC+3).
  function countDownDate(d) {
    return new Date(d.getTime() + 3 * 3600 * 1000).toISOString().slice(0, 19).replace("T", " ");
  }

  // Remember a closed bar for this visit only. The key includes the end date, so a new offer shows again.
  function closedKey() {
    return "cob-closed-" + salla.config.get("app.offer_ends_at");
  }

  function wasClosed() {
    try { return !!sessionStorage.getItem(closedKey()); } catch (e) { return false; }
  }

  function addCloseButton(bar) {
    var close = document.createElement("button");
    close.type = "button";
    close.setAttribute("aria-label", lang() === "ar" ? "إغلاق" : "Close");
    close.textContent = "✕";
    close.style.cssText = "background:none;border:0;color:#fff;cursor:pointer;font-size:16px;margin-inline-start:8px";
    close.addEventListener("click", function () {
      bar.remove();
      try { sessionStorage.setItem(closedKey(), "1"); } catch (e) {}
    });
    bar.append(close);
  }

  function render() {
    if (document.getElementById(BAR_ID)) return; // never render twice
    if (wasClosed()) return;
    if (!enabled(salla.config.get("app.offer_enabled"))) return;

    var message = text(salla.config.get("app.offer_text"));
    var ends = new Date(salla.config.get("app.offer_ends_at"));
    if (!message || isNaN(ends) || ends <= new Date()) return; // nothing to show, or already over

    var bar = document.createElement("div");
    bar.id = BAR_ID;
    bar.setAttribute("role", "region");
    bar.setAttribute("aria-label", lang() === "ar" ? "عرض لفترة محدودة" : "Limited-time offer");
    bar.style.cssText =
      "display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:8px 16px;" +
      "padding:8px 16px;color:#fff;font-size:14px;font-weight:600;" +
      "background:" + (salla.config.get("app.offer_color") || "var(--color-primary,#b91c1c)");

    var label = document.createElement("span");
    label.textContent = "⏰ " + message;
    bar.append(label);

    var timer = document.createElement("salla-count-down");
    timer.setAttribute("date", countDownDate(ends));
    timer.setAttribute("size", "sm");
    timer.setAttribute("color", "light");
    timer.setAttribute("digits", "en");
    bar.append(timer);

    var link = salla.config.get("app.offer_link");
    if (link && /^https?:\/\//.test(link)) {
      var a = document.createElement("a");
      a.href = link;
      a.textContent = lang() === "ar" ? "تسوّق الآن" : "Shop now";
      a.style.cssText = "color:#fff;text-decoration:underline";
      bar.append(a);
    }

    addCloseButton(bar);
    document.body.prepend(bar);

    // Remove the bar when the offer ends, checked every 30 seconds.
    var check = setInterval(function () {
      if (new Date() >= ends) {
        bar.remove();
        clearInterval(check);
      }
    }, 30000);
  }

  // Run once the store page and the SDK are ready.
  salla.onReady(render);
})();
