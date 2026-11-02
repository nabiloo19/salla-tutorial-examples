(function () {
  // Renewal Desk, the store side: an App Snippet. When the merchant's plan product (the
  // plan_product_id setting) goes into the cart, it becomes a subscription that renews every
  // renew_every_days days. Every other product stays a normal purchase. Set APP_ID to your app's ID.
  var APP_ID = 1234567890; // your App ID from the Partner Portal

  salla.onReady(function () {
    var planId = Number(salla.config.get("app.plan_product_id"));
    var days = Number(salla.config.get("app.renew_every_days")) || 30;
    if (!planId) return; // the merchant hasn't picked the product yet
    var store = window.salla; // the store-wide SDK: cart events and component hooks live here

    // Turn the plan product into a subscription when it goes into the cart.
    store.cart.event.onBeforeAddItem(function (item) {
      if (Number(item.id) !== planId) return; // any other product stays a normal purchase
      item.set("recurring[app_id]", APP_ID);
      item.set("recurring[slug]", "every-" + days + "-days");
      item.set("recurring[interval_unit]", "day");
      item.set("recurring[interval_count]", days);
    });

    // Show "Subscribe" on the plan product's button.
    store.hooks.registerHook("salla-add-product-button", "componentDidLoad", function (component) {
      if (Number(component.productId) !== planId) return;
      component.showQuickBuy = false; // "Buy now" skips the cart, so it would sell one period without renewal
      if (component.host.getAttribute("type") !== "submit") return;
      var label = document.documentElement.lang === "en" ? "Subscribe" : "اشترك";
      var setLabel = function () {
        if (component.host.textContent.indexOf(label) < 0) component.btn.setText(label);
      };
      // Hiding "Buy now" makes the button draw itself again with the theme's text, so put ours back each time.
      new MutationObserver(setLabel).observe(component.host, { childList: true, subtree: true, characterData: true });
      setLabel();
    });
  });
})();
