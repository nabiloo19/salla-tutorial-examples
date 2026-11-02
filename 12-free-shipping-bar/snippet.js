(function () {
  // Free Shipping Bar: an App Snippet. Salla adds it to every page of the store, on any theme.
  // It shows a bar at the bottom: "Add 120 SAR more to get free shipping", with a progress line,
  // and updates it as the customer changes their cart.
  // The goal amount is the merchant's app setting free_shipping_goal, read with salla.config.get("app.<setting id>").
  // window.salla is the store's Storefront SDK: events, cart, config.
  var BAR_ID = "fsb-progress";

  function readSubtotal(payload) {
    // Different cart responses nest the cart differently. Look in the usual places.
    var d = (payload && payload.data) || payload || {};
    var cart = d.cart || d;
    var v = cart.sub_total != null ? cart.sub_total : cart.total;
    if (v && typeof v === "object") v = v.amount;
    var n = parseFloat(v);
    return isNaN(n) ? 0 : n;
  }

  // The store's language comes from the page; Arabic unless it's English.
  function t(ar, en) {
    return document.documentElement.lang === "en" ? en : ar;
  }

  function render(subtotal) {
    var goal = Number(salla.config.get("app.free_shipping_goal")) || 0;
    if (!goal) return;

    var bar = document.getElementById(BAR_ID);
    if (!bar) {
      bar = document.createElement("div");
      bar.id = BAR_ID;
      bar.setAttribute("role", "status");
      bar.style.cssText =
        "position:fixed;inset-inline:0;bottom:0;z-index:50;padding:10px 16px;" +
        "background:var(--color-primary,#004d5a);color:#fff;font-size:14px;text-align:center";
      // innerHTML is safe here: the markup is fixed text, nothing from the store or customer.
      bar.innerHTML =
        '<div data-text style="font-weight:600;margin-bottom:6px"></div>' +
        '<div style="height:6px;border-radius:3px;background:rgba(255,255,255,.3);overflow:hidden">' +
        '<div data-fill style="height:100%;width:0;background:#fff;transition:width .3s"></div></div>';
      document.body.appendChild(bar);
    }

    var left = Math.max(goal - subtotal, 0);
    var pct = Math.min((subtotal / goal) * 100, 100);
    bar.querySelector("[data-fill]").style.width = pct + "%";
    bar.querySelector("[data-text]").textContent =
      left > 0
        ? t("🚚 أضف " + left.toFixed(0) + " ريال للحصول على شحن مجاني",
            "🚚 Add " + left.toFixed(0) + " SAR more to get free shipping")
        : t("🎉 حصلت على شحن مجاني!", "🎉 You've got free shipping!");
  }

  // Listen at the top level so no cart event is missed.
  salla.event.on("cart::item.added", function (e) { render(readSubtotal(e)); });
  salla.event.on("cart::updated", function (e) { render(readSubtotal(e)); });

  // First paint: read the current cart once the store is ready.
  salla.onReady(function () {
    salla.cart.details().then(function (res) { render(readSubtotal(res)); })
      .catch(function () { render(0); });
  });
})();
