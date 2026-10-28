// VIP Club: the store side. Paste this into your app's snippet in the Partners Portal.
(function () {
  var BASE = "https://your-server.example.com"; // your server's public URL, no slash at the end
  var APP_ID = 1234567890;                       // your app's ID in the Partners Portal
  var PLAN = { slug: "vip-club", interval_unit: "month", interval_count: 1 };
  var S = window.salla; // the store's SDK: cart events and component hooks live here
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

  function benefits(club) {
    var parts = [];
    if (club.discount) parts.push(t("خصم " + club.discount + "% على كل طلب", club.discount + "% off every order"));
    if (club.free_shipping) parts.push(t("شحن مجاني", "free shipping"));
    return parts.join(t(" و", " and "));
  }

  function banner(cls, title, text, link) {
    var box = el(link ? "a" : "div", "vip-box " + cls);
    if (link) box.href = link;
    var icon = el("span", "vip-icon");
    icon.appendChild(el("i", "sicon-crown"));
    var body = el("span", "vip-text");
    body.append(el("b", "", title), typeof text === "string" ? el("span", "", text) : text);
    box.append(icon, body);
    return box;
  }

  // ---------- the membership product: it sells a monthly subscription, not a one-time item ----------

  var club = null; // the store's club offer, once our server has answered

  // Both are registered straight away, so they can't miss the cart or the button. They act once `club` is known.
  function membershipProduct(clubReady) {
    // When it goes into the cart, send it as a monthly subscription for our app.
    S.cart.event.onBeforeAddItem(function (item) {
      if (!club || Number(item.id) !== club.product_id) return; // every other product stays a normal purchase
      var recurring = { app_id: APP_ID, slug: PLAN.slug, interval_unit: PLAN.interval_unit, interval_count: PLAN.interval_count };
      if (item.payload.getRawData() instanceof FormData) {
        // The product page sends a form: one field per value, recurring[app_id] and so on.
        Object.keys(recurring).forEach(function (key) { item.payload.set("recurring[" + key + "]", recurring[key]); });
      } else {
        item.payload.set("recurring", recurring); // product cards send a plain object
      }
    });

    S.hooks.registerHook("salla-add-product-button", "componentDidLoad", function (button) {
      clubReady.then(function () {
        if (!club || Number(button.productId) !== club.product_id) return;
        button.showQuickBuy = false; // "Buy now" skips the cart, so it would sell one month without renewal
        if (button.host.getAttribute("type") !== "submit") return; // only the big button on the product page
        // money() returns HTML (the riyal icon), so the label is built as HTML, never as text.
        var label = "<span class=\"vip-label\">" + t("انضم للنادي: ", "Join the club: ") + money(club.price) + t(" شهريًا", " a month") + "</span>";
        var tries = 0;
        var setLabel = function () {
          if (button.host.querySelector(".vip-label") || tries++ > 5) return;
          button.btn.setText(label);
        };
        // Hiding "Buy now" makes the button draw itself again with the theme's text, so put ours back each time.
        new MutationObserver(setLabel).observe(button.host, { childList: true, subtree: true, characterData: true });
        setLabel();
        if (!document.querySelector(".vip-join")) {
          button.host.insertAdjacentElement("afterend", banner("vip-join", t("مزايا العضوية", "Member benefits"),
            benefits(club) + t(". تتجدد كل شهر، ويمكنك الإلغاء متى شئت.", ". Renews every month. Cancel any time.")));
        }
      });
    });
  }

  function addStyles() {
    var css = el("style");
    css.textContent =
      ".vip-box{display:flex;gap:12px;align-items:center;padding:12px 14px;margin:12px 0;border-radius:12px;text-decoration:none;color:inherit;font-family:var(--font-main,inherit);" +
      "border:1px solid color-mix(in srgb,#b8860b 40%,transparent);background:color-mix(in srgb,#b8860b 9%,transparent)}" +
      ".vip-icon{width:40px;height:40px;border-radius:50%;display:grid;place-items:center;flex:none;font-size:20px;color:#8a6508;background:color-mix(in srgb,#b8860b 18%,transparent)}" +
      ".vip-text{display:grid;gap:2px;font-size:.9em;line-height:1.6}.vip-text b{font-size:1.02em}" +
      ".vip-code{font-family:ui-monospace,monospace;font-weight:700;letter-spacing:.06em;padding:0 6px;border-radius:4px;background:rgba(127,127,127,.15)}";
    document.head.appendChild(css);
  }

  // ---------- start ----------

  S.onReady(function () {
    var clubReady = fetch(BASE + "/api/store/" + S.config.get("store.id") + "/club")
      .then(function (r) { return r.json(); })
      .then(function (c) { if (c.active) club = c; })
      .catch(function () {}); // our server is down: the store stays as it is
    membershipProduct(clubReady);

    clubReady.then(function () {
      if (!club) return;
      addStyles();
      var productId = Number(S.config.get("page.id"));

      // Any other product: tell customers what members get, and where to join.
      if (S.url.is_page("product.single") && productId !== club.product_id) {
        var anchor = document.querySelector("salla-add-product-button");
        var offer = el("span", "", benefits(club) + t(". انضم بـ", ". Join for "));
        var price = el("span");
        price.innerHTML = money(club.price); // HTML (the riyal icon)
        offer.append(price, t(" شهريًا.", " a month."));
        var box = banner("vip-offer", t("أعضاء نادي VIP يوفرون هنا", "VIP Club members save here"), offer, club.product_url || null);
        if (anchor) (anchor.closest("form") || anchor).after(box);
      }

      // The cart: remind members of the code. It only works for customers in the members' group.
      if (S.url.is_page("cart")) {
        var b = banner("vip-cart", t("عضو في نادي VIP؟", "A VIP Club member?"), "");
        var line = b.querySelector(".vip-text span");
        line.append(t("اكتب الكود ", "Use the code "), el("span", "vip-code", club.code), t(" في خانة الكوبون.", " in the coupon box."));
        (document.querySelector("main") || document.body).prepend(b);
      }
    });
  });
})();
