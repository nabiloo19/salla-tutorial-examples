// Rentals: the store side. Paste this into your app's snippet in the Partners Portal.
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

  var DAY = 86400000;
  var dayNumber = function (s) { return Date.parse(s + "T00:00:00Z") / DAY; };
  var addDays = function (s, n) { return new Date((dayNumber(s) + n) * DAY).toISOString().slice(0, 10); };
  function niceDay(s) {
    return new Date(s + "T12:00:00Z").toLocaleDateString(ar ? "ar-SA-u-ca-gregory-nu-latn" : "en-GB", { weekday: "short", day: "numeric", month: "short" });
  }

  var errors = {
    not_available: t("بعض هذه الأيام محجوزة بالكامل. اختر أيامًا أخرى.", "Some of these days are fully booked. Pick other days."),
    too_short: t("أقل مدة للتأجير أطول من ذلك.", "The minimum rental is longer than that."),
    too_long: t("أطول مدة للتأجير 60 يومًا.", "The longest rental is 60 days."),
    too_many: t("محاولات كثيرة، انتظر قليلًا ثم جرّب.", "Too many tries. Wait a moment and try again."),
    pick_options: t("اختر المقاس أو الخيارات أولًا.", "Pick the size or options first."),
  };

  // ---------- the product page: pick dates, see the price, book ----------

  function rentBox(storeId, productId, info) {
    // A rental is booked through our dates, so the theme's own add-to-cart button and quantity go.
    // The options box (a size, say) stays: the customer still picks those.
    var form = document.querySelector("salla-add-product-button");
    form = form && (form.closest("form") || form);
    var hidden = document.querySelectorAll("salla-add-product-button, salla-quantity-input");
    hidden.forEach(function (n) { n.style.display = "none"; });

    var box = el("section", "rn-box");
    box.setAttribute("aria-label", t("تأجير", "Rent"));
    if (form) form.after(box);
    else (document.querySelector("main") || document.body).appendChild(box);

    var head = el("div", "rn-head");
    var badge = el("span", "rn-icon");
    badge.appendChild(el("i", "sicon-calendar"));
    head.appendChild(badge);
    var text = el("div");
    text.appendChild(el("div", "rn-title", t("استأجره بالأيام", "Rent it by the day")));
    var price = el("p", "rn-text");
    // money() returns HTML (the riyal icon), so it goes in as HTML, never as text.
    price.innerHTML = money(info.price) + " " + t("لليوم", "a day") +
      (info.min_days > 1 ? " · " + t("أقل مدة " + info.min_days + " أيام", "at least " + info.min_days + " days") : "");
    text.appendChild(price);
    head.appendChild(text);
    box.appendChild(head);

    var full = {};
    info.full_days.forEach(function (d) { full[d] = true; });

    function dateField(label) {
      var f = el("label", "rn-field");
      f.appendChild(el("span", "", label));
      var input = el("input", "rn-input");
      input.type = "date";
      input.min = info.today;
      input.max = addDays(info.today, 120);
      f.appendChild(input);
      return { field: f, input: input };
    }
    var from = dateField(t("من", "From"));
    var to = dateField(t("إلى", "To"));
    from.input.value = info.today;
    to.input.value = addDays(info.today, Math.max(1, info.min_days) - 1);
    var dates = el("div", "rn-dates");
    dates.append(from.field, to.field);
    box.appendChild(dates);

    var summary = el("div", "rn-summary");
    box.appendChild(summary);
    if (info.full_days.length) {
      var soon = info.full_days.slice(0, 6).map(niceDay).join("، ");
      box.appendChild(el("p", "rn-note", t("محجوز بالكامل: ", "Fully booked: ") + soon + (info.full_days.length > 6 ? "…" : "")));
    }

    var book = document.createElement("salla-button");
    book.setAttribute("width", "wide");
    book.textContent = t("احجز هذه الأيام", "Book these days");
    box.appendChild(book);

    function picked() {
      var a = from.input.value, b = to.input.value;
      if (!a || !b || b < a) return { error: t("اختر تاريخ نهاية بعد تاريخ البداية.", "Pick an end date after the start date.") };
      var days = dayNumber(b) - dayNumber(a) + 1;
      if (days < info.min_days) return { error: t("أقل مدة " + info.min_days + " أيام.", "At least " + info.min_days + " days.") };
      for (var d = a; d <= b; d = addDays(d, 1)) {
        if (full[d]) return { error: t("يوم " + niceDay(d) + " محجوز بالكامل.", niceDay(d) + " is fully booked.") };
      }
      return { start: a, end: b, days: days };
    }

    function update() {
      if (to.input.value < from.input.value) to.input.value = addDays(from.input.value, Math.max(1, info.min_days) - 1);
      var p = picked();
      summary.replaceChildren();
      summary.classList.toggle("rn-bad", Boolean(p.error));
      if (p.error) { summary.appendChild(el("span", "", p.error)); return; }
      var line = el("span");
      line.innerHTML = p.days + " " + t(p.days === 1 ? "يوم" : "أيام", p.days === 1 ? "day" : "days") + " × " + money(info.price);
      var total = el("b");
      total.innerHTML = money(p.days * info.price);
      summary.append(line, total);
      if (info.deposit) summary.appendChild(el("small", "", t("يُضاف تأمين يُسترد عند إرجاع المنتج", "A refundable deposit is added")));
    }
    from.input.addEventListener("change", update);
    to.input.addEventListener("change", update);
    update();

    var busy = false;
    book.addEventListener("click", function () {
      var p = picked();
      if (p.error || busy) return;
      busy = true;
      // A product with options needs the customer's choices from the theme's own options box.
      var picker = document.querySelector("salla-product-options");
      var options = {};
      Promise.resolve(picker && picker.getSelectedOptionsData ? picker.getSelectedOptionsData() : {}).then(function (chosen) {
        options = chosen || {};
        if (Object.keys(options).some(function (k) { return options[k] === "" || options[k] == null; })) throw { error: "pick_options" };
        return fetch(BASE + "/api/store/" + storeId + "/holds", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ product_id: productId, start: p.start, end: p.end }),
        });
      }).then(function (r) {
        return r.json().then(function (res) {
          if (r.status !== 201) throw res;
          // One unit of this product is one day. The note carries the booking code back to us in order.created.
          return S.cart.addItem({ id: productId, quantity: res.days, options: options, notes: res.notes }).then(function () {
            if (res.deposit_product_id) return S.cart.addItem({ id: res.deposit_product_id, quantity: 1, notes: "#RENT-" + res.code });
          });
        });
      }).then(function () {
        location.href = S.url.get("cart");
      }).catch(function (err) {
        busy = false;
        S.notify.error(errors[err && err.error] || t("تعذّر الحجز، حاول مرة أخرى.", "Couldn't book. Try again."));
      });
    });
  }

  function addStyles() {
    var css = el("style");
    css.textContent =
      ".rn-box{border:1px solid rgba(127,127,127,.25);border-radius:12px;padding:16px;margin:16px 0;display:grid;gap:12px;font-family:var(--font-main,inherit);background:rgba(127,127,127,.04)}" +
      ".rn-head{display:flex;gap:12px;align-items:center}" +
      ".rn-icon{width:44px;height:44px;border-radius:50%;display:grid;place-items:center;flex:none;color:var(--color-primary,#004d5b);background:color-mix(in srgb,var(--color-primary,#004d5b) 12%,transparent);font-size:20px}" +
      ".rn-title{font-weight:700}.rn-text,.rn-note{margin:0;font-size:.9em;opacity:.85;line-height:1.7}.rn-note{opacity:.7}" +
      ".rn-dates{display:grid;grid-template-columns:1fr 1fr;gap:8px}" +
      ".rn-field{display:grid;gap:6px;font-size:.9em}" +
      ".rn-input{font:inherit;color:inherit;background:transparent;border:1px solid rgba(127,127,127,.35);border-radius:8px;padding:10px 12px;width:100%;box-sizing:border-box;min-height:44px}" +
      ".rn-summary{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:4px 12px;padding:12px;border-radius:8px;background:color-mix(in srgb,var(--color-primary,#004d5b) 8%,transparent)}" +
      ".rn-summary b{font-size:1.2em;color:var(--color-primary,#004d5b)}.rn-summary small{flex-basis:100%;opacity:.75}" +
      ".rn-summary.rn-bad{background:rgba(245,67,74,.1);color:#c81e25}" +
      "salla-button:not(:defined){display:block;text-align:center;padding:10px;border-radius:8px;cursor:pointer;color:var(--color-primary-reverse,#fff);background:var(--color-primary,#004d5b)}";
    document.head.appendChild(css);
  }

  // ---------- start: only on a product the merchant made rentable ----------

  S.onReady(function () {
    if (!S.url.is_page("product.single")) return;
    var storeId = S.config.get("store.id");
    var productId = Number(S.config.get("page.id"));
    fetch(BASE + "/api/store/" + storeId + "/items/" + productId)
      .then(function (r) { return r.json(); })
      .then(function (info) {
        if (!info.rentable) return; // not a rental, or the store's plan has ended: the normal product page stays
        addStyles();
        rentBox(storeId, productId, info);
      })
      .catch(function () {}); // our server is down: leave the product page as it is
  });
})();
