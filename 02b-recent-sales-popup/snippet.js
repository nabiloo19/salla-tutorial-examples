// Recent Sales Popup: the store side. Paste this into your app's snippet in the Partners Portal.
(function () {
  // Runs on every page of the store, inside the store's own page, with Salla's
  // Storefront SDK (window.salla) already loaded. It asks your server for recent sales
  // and shows a few of them in a small popup, then stays quiet.
  // Change BASE to your server's address; the timings below are in milliseconds.
  var BASE = "https://your-server.example.com"; // your server's public URL, no slash at the end
  var FIRST_DELAY = 8000;  // wait before the first popup
  var SHOW_FOR = 6000;     // how long each popup stays
  var GAP = 20000;         // pause between popups
  var MAX_PER_PAGE = 4;    // never more than this on one page

  var S = window.salla; // the store's SDK
  if (!S) return;

  // The store's language: Arabic unless the page says English.
  var ar = (document.documentElement.lang || "ar").indexOf("en") !== 0;
  var t = function (a, e) { return ar ? a : e; };
  var num = function (n) { return S.helpers && S.helpers.number ? S.helpers.number(n) : String(n); };

  // ---------- the text: "سارة من الرياض اشترت هذا قبل ساعتين" ----------

  // Arabic counts: 1 دقيقة, 2 دقيقتين, 3 to 10 دقائق, 11 and up دقيقة
  function count(n, one, two, few, many) {
    if (n === 1) return one;
    if (n === 2) return two;
    return num(n) + " " + (n <= 10 ? few : many);
  }

  function ago(minutes) {
    if (!ar) {
      if (minutes < 60) return minutes + (minutes === 1 ? " minute ago" : " minutes ago");
      var h = Math.round(minutes / 60);
      return h < 24 ? h + (h === 1 ? " hour ago" : " hours ago") : "yesterday";
    }
    if (minutes < 60) return "قبل " + count(minutes, "دقيقة", "دقيقتين", "دقائق", "دقيقة");
    var hours = Math.round(minutes / 60);
    if (hours < 24) return "قبل " + count(hours, "ساعة", "ساعتين", "ساعات", "ساعة");
    return "أمس";
  }

  function who(sale) {
    var name = sale.name || t(sale.female ? "إحدى العميلات" : "أحد العملاء", "A customer");
    var from = sale.city ? t(" من ", " from ") + sale.city : "";
    return name + from + " " + t(sale.female ? "اشترت" : "اشترى", "bought");
  }

  // ---------- the popup ----------

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text; // textContent, never innerHTML: names come from customers
    return n;
  }

  // A dark store page gets the dark palette.
  function pageIsDark() {
    var c = (getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g) || []).map(Number);
    if (c.length < 3 || c[3] === 0) return false;
    return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] < 128;
  }

  function addStyles() {
    var css = el("style");
    css.textContent =
      ".rsp{--rsp-bg:#fff;--rsp-text:#1f2a2c;--rsp-muted:#6b7778;--rsp-border:#e4e7e8;--rsp-accent:var(--color-primary,#004d5b);" +
      "position:fixed;bottom:16px;inset-inline-start:16px;z-index:9990;box-sizing:border-box;width:min(340px,calc(100vw - 32px));display:flex;gap:12px;align-items:center;" +
      "padding:10px 12px;background:var(--rsp-bg);color:var(--rsp-text);border:1px solid var(--rsp-border);border-radius:12px;" +
      "box-shadow:0 8px 24px rgba(0,0,0,.12);font:inherit;text-decoration:none;opacity:0;transform:translateY(12px);transition:opacity .3s,transform .3s}" +
      ".rsp.rsp-dark{--rsp-bg:#1c2124;--rsp-text:#eef1f2;--rsp-muted:#9aa5a8;--rsp-border:#30373c;--rsp-accent:#eef1f2}" +
      ".rsp.rsp-in{opacity:1;transform:none}" +
      ".rsp-img{flex:none;width:52px;height:52px;border-radius:8px;object-fit:cover;background:var(--rsp-border)}" +
      ".rsp-icon{flex:none;width:52px;height:52px;border-radius:8px;display:grid;place-items:center;font-size:22px;color:var(--rsp-accent);background:var(--rsp-border)}" +
      ".rsp-body{flex:1;min-width:0;display:grid;gap:2px;line-height:1.4}" +
      ".rsp-who{font-size:.8rem;color:var(--rsp-muted)}" +
      ".rsp-what{font-size:.9rem;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
      ".rsp-when{font-size:.75rem;color:var(--rsp-accent)}" +
      ".rsp-close{flex:none;align-self:flex-start;width:24px;height:24px;border:0;border-radius:50%;background:transparent;color:var(--rsp-muted);cursor:pointer;font-size:14px;line-height:24px}" +
      ".rsp-close:hover{background:var(--rsp-border)}" +
      "@media (prefers-reduced-motion:reduce){.rsp{transition:none}}";
    document.head.appendChild(css);
  }

  var box = null;

  function show(sale) {
    if (box) box.remove();
    box = el("a", "rsp" + (pageIsDark() ? " rsp-dark" : ""));
    box.href = sale.product.url || "#";
    box.setAttribute("role", "status");

    if (sale.product.image) {
      var img = el("img", "rsp-img");
      img.src = sale.product.image;
      img.alt = "";
      box.appendChild(img);
    } else {
      var icon = el("span", "rsp-icon");
      icon.appendChild(el("i", "sicon-shopping-bag"));
      box.appendChild(icon);
    }

    var body = el("span", "rsp-body");
    body.appendChild(el("span", "rsp-who", who(sale)));
    body.appendChild(el("span", "rsp-what", sale.product.name));
    body.appendChild(el("span", "rsp-when", ago(sale.minutes_ago)));
    box.appendChild(body);

    var close = el("button", "rsp-close", "✕");
    close.type = "button";
    close.setAttribute("aria-label", t("إغلاق", "Close"));
    close.addEventListener("click", function (e) {
      e.preventDefault();
      stopped = true;
      try { sessionStorage.setItem("rsp-off", "1"); } catch (err) {} // closed once: quiet for this visit
      hide();
    });
    box.appendChild(close);

    document.body.appendChild(box);
    requestAnimationFrame(function () { requestAnimationFrame(function () { box.classList.add("rsp-in"); }); });
  }

  function hide() {
    if (!box) return;
    var old = box;
    box = null;
    old.classList.remove("rsp-in");
    setTimeout(function () { old.remove(); }, 300);
  }

  // ---------- start ----------

  var stopped = false;

  // salla.onReady waits until the store page and the SDK are fully set up.
  S.onReady(function () {
    // The customer closed the popup earlier in this visit: stay quiet. (sessionStorage can
    // throw in private windows, so it's wrapped.)
    try { if (sessionStorage.getItem("rsp-off")) return; } catch (err) {}

    var storeId = S.config.get("store.id");
    if (!storeId) return;
    var product = S.url.is_page("product.single") ? S.config.get("page.id") : ""; // its own sales come first

    // Ask for this store's recent sales. Any error means no popup, never a broken page.
    fetch(BASE + "/api/recent-sales/" + storeId + "?product=" + encodeURIComponent(product || ""))
      .then(function (r) { return r.ok ? r.json() : { sales: [] }; })
      .then(function (data) {
        var sales = (data.sales || []).slice(0, MAX_PER_PAGE);
        if (!sales.length) return; // no recent sales: show nothing, never made-up ones
        addStyles();
        var i = 0;
        function next() {
          if (stopped || i >= sales.length) return;
          show(sales[i++]);
          setTimeout(function () {
            hide();
            setTimeout(next, GAP);
          }, SHOW_FOR);
        }
        setTimeout(next, FIRST_DELAY);
      })
      .catch(function () {}); // the store must never break because of us
  });
})();
