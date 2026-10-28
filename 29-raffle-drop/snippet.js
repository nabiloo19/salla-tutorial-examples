// Raffle Drop: the store side. Paste this into your app's snippet in the Partners Portal.
(function () {
  var BASE = "https://your-server.example.com"; // your server's public URL, no slash at the end
  var S = window.salla; // the store's SDK (the snippet's own `salla` is scoped to the app)
  if (!S) return;

  var ar = (document.documentElement.lang || "ar").indexOf("en") !== 0;
  var t = function (a, e) { return ar ? a : e; };

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function money(n) {
    return S.money ? S.money(n) : Number(n).toLocaleString() + " " + t("ر.س", "SAR");
  }

  function timeLeft(iso) {
    var ms = new Date(iso) - Date.now();
    if (ms <= 0) return null;
    var days = Math.floor(ms / 86400000), hours = Math.floor(ms / 3600000) % 24;
    if (days > 0) return t("باقي " + days + " يوم و" + hours + " ساعة", days + "d " + hours + "h left");
    var mins = Math.floor(ms / 60000) % 60;
    return t("باقي " + hours + " ساعة و" + mins + " دقيقة", hours + "h " + mins + "m left");
  }

  function banner(r) {
    var box = el("section", "rd-box");
    box.setAttribute("aria-label", t("السحب على الجوائز", "Prize draw"));
    var icon = el("span", "rd-icon");
    icon.appendChild(el("i", "sicon-gift"));
    var text = el("div", "rd-text");
    if (r.state === "won") {
      text.appendChild(el("b", "", t("🎉 مبروك للفائز " + r.winner, "🎉 Congratulations to " + r.winner)));
      text.appendChild(el("span", "", t("فاز بـ" + r.prize + " في «" + r.title + "»", "Won " + r.prize + " in \"" + r.title + "\"")));
    } else if (r.state === "closing") {
      text.appendChild(el("b", "", t("انتهى الدخول في «" + r.title + "»", "Entries for \"" + r.title + "\" are closed")));
      text.appendChild(el("span", "", t("نعلن الفائز قريبًا. " + r.entries + " طلب مشارك.", "Winner coming soon. " + r.entries + " orders entered.")));
    } else {
      text.appendChild(el("b", "", t("ادخل السحب على " + r.prize, "Win " + r.prize)));
      var rule = el("span", "", t("كل ", "Every "));
      var amount = el("span");
      amount.innerHTML = money(r.every_amount); // money() returns HTML (the riyal icon), so it goes in as HTML, never as text
      rule.append(amount, t(" في طلبك = فرصة للفوز. ", " in your order = one chance. ") +
        (r.entries ? t(r.entries + " طلب مشارك حتى الآن.", r.entries + " orders so far.") : t("كن أول المشاركين.", "Be the first to enter.")));
      text.appendChild(rule);
      var left = el("span", "rd-time", timeLeft(r.ends_at) || "");
      text.appendChild(left);
      var timer = setInterval(function () {
        var s = timeLeft(r.ends_at);
        if (!s) { clearInterval(timer); box.remove(); return; }
        left.textContent = s;
      }, 30000);
    }
    box.append(icon, text);
    return box;
  }

  function addStyles() {
    var css = el("style");
    css.textContent =
      ".rd-box{display:flex;gap:12px;align-items:center;margin:12px auto;max-width:1200px;box-sizing:border-box;padding:12px 16px;border-radius:12px;" +
      "font-family:var(--font-main,inherit);color:var(--color-primary-reverse,#fff);background:var(--color-primary,#004d5b)}" +
      ".rd-icon{width:44px;height:44px;border-radius:50%;display:grid;place-items:center;flex:none;font-size:22px;background:rgba(255,255,255,.18)}" +
      ".rd-text{display:grid;gap:2px;line-height:1.6;font-size:.92em;min-width:0}.rd-text b{font-size:1.05em}" +
      ".rd-time{font-size:.85em;opacity:.85}" +
      "@media (max-width:480px){.rd-box{margin:8px;border-radius:10px}}";
    document.head.appendChild(css);
  }

  // ---------- start: on the home page, product pages and the cart ----------

  S.onReady(function () {
    if (!(S.url.is_page("index") || S.url.is_page("product.single") || S.url.is_page("cart"))) return;
    fetch(BASE + "/api/store/" + S.config.get("store.id") + "/raffle")
      .then(function (r) { return r.json(); })
      .then(function (r) {
        if (!r.active) return; // no raffle, or the store's plan has ended
        addStyles();
        var main = document.querySelector("main") || document.body;
        main.prepend(banner(r));
      })
      .catch(function () {}); // our server is down: the store stays as it is
  });
})();
