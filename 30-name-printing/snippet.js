// Name Printing: the store side. Paste this into your app's snippet in the Partners Portal.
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

  // The fonts this store offers, from Google Fonts. Only the ones the store has are loaded.
  function loadFonts(fonts) {
    var link = el("link");
    link.rel = "stylesheet";
    link.href = "https://fonts.googleapis.com/css2?" + fonts.map(function (f) {
      return "family=" + f.name.replace(/ /g, "+") + ":wght@" + f.weight;
    }).join("&") + "&display=swap";
    document.head.appendChild(link);
  }

  function printBox(storeId, productId, cfg) {
    // The name is part of the product, so the theme's own add-to-cart goes and ours replaces it.
    var anchor = document.querySelector("salla-add-product-button");
    var form = anchor && (anchor.closest("form") || anchor);
    if (anchor) anchor.style.display = "none";

    var box = el("section", "np-box");
    box.setAttribute("aria-label", t("الطباعة بالاسم", "Name printing"));
    if (form) form.after(box);
    else (document.querySelector("main") || document.body).appendChild(box);

    var font = cfg.fonts[0], color = cfg.colors[0];

    // The preview: the product photo with the name on top, where the merchant placed it.
    var stage = el("div", "np-stage");
    var img = el("img");
    img.src = cfg.image;
    img.alt = "";
    var name = el("span", "np-name");
    name.style.left = cfg.x + "%";
    name.style.top = cfg.y + "%";
    name.style.fontSize = cfg.size + "cqw";
    stage.append(img, name);
    box.appendChild(stage);

    var field = el("label", "np-field");
    field.appendChild(el("span", "", t("الاسم المطبوع", "Name to print")));
    var input = el("input", "np-input");
    input.maxLength = cfg.max_chars;
    input.placeholder = t("اكتب الاسم هنا", "Type the name");
    field.appendChild(input);
    var count = el("small", "np-count");
    field.appendChild(count);
    box.appendChild(field);

    function chips(title, items, render, pick) {
      var wrap = el("div", "np-group");
      wrap.appendChild(el("span", "np-label", title));
      var row = el("div", "np-chips");
      items.forEach(function (item, i) {
        var b = el("button", "np-chip");
        b.type = "button";
        b.setAttribute("aria-pressed", String(i === 0));
        render(b, item);
        b.addEventListener("click", function () {
          row.querySelectorAll(".np-chip").forEach(function (c) { c.setAttribute("aria-pressed", String(c === b)); });
          pick(item);
          draw();
        });
        row.appendChild(b);
      });
      wrap.appendChild(row);
      return wrap;
    }
    if (cfg.fonts.length > 1) box.appendChild(chips(t("الخط", "Font"), cfg.fonts, function (b, f) {
      b.textContent = f.label;
      b.style.fontFamily = "'" + f.name + "'";
    }, function (f) { font = f; }));
    box.appendChild(chips(t("اللون", "Color"), cfg.colors, function (b, c) {
      b.classList.add("np-swatch");
      b.style.background = c.hex;
      b.title = c.label;
      b.setAttribute("aria-label", c.label);
    }, function (c) { color = c; }));

    var add = document.createElement("salla-button");
    add.setAttribute("width", "wide");
    add.textContent = t("أضف للسلة مع الاسم", "Add to cart with the name");
    box.appendChild(add);

    function draw() {
      var text = input.value.trim();
      name.textContent = text || t("اسمك هنا", "Your name");
      name.classList.toggle("np-sample", !text);
      name.style.fontFamily = "'" + font.name + "', sans-serif";
      name.style.fontWeight = font.weight;
      name.style.color = color.hex;
      // A light color on a light photo needs a shadow to be readable, and the other way round.
      name.style.textShadow = color.key === "white" ? "0 1px 3px rgba(0,0,0,.6)" : "0 1px 2px rgba(255,255,255,.5)";
      count.textContent = [...input.value].length + " / " + cfg.max_chars;
    }
    input.addEventListener("input", draw);
    draw();

    var busy = false;
    add.addEventListener("click", function () {
      if (busy) return;
      if (!input.value.trim()) { input.focus(); return S.notify.error(t("اكتب الاسم الذي تريد طباعته.", "Type the name to print.")); }
      busy = true;
      // A product with options (a size, say) needs the customer's choices from the theme's own options box.
      var picker = document.querySelector("salla-product-options");
      var options = {};
      Promise.resolve(picker && picker.getSelectedOptionsData ? picker.getSelectedOptionsData() : {}).then(function (chosen) {
        options = chosen || {};
        if (Object.keys(options).some(function (k) { return options[k] === "" || options[k] == null; })) throw { error: "pick_options" };
        return fetch(BASE + "/api/store/" + storeId + "/products/" + productId + "/note", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: input.value, font: font.key, color: color.key }),
        });
      }).then(function (r) {
        return r.json().then(function (res) {
          if (!res.notes) throw res;
          // The note carries the name and the style. The merchant reads it on the order, and our server gets it in order.created.
          return S.cart.addItem({ id: productId, quantity: 1, options: options, notes: res.notes });
        });
      }).then(function () {
        busy = false;
        S.notify.success(t("أُضيف المنتج مع الاسم إلى السلة", "Added to your cart with the name"));
      }).catch(function (err) {
        busy = false;
        S.notify.error(err && err.error === "pick_options" ? t("اختر خيارات المنتج أولًا، مثل المقاس.", "Pick the product's options first, such as the size.")
          : err && err.error === "bad_text"
          ? t("استخدم حروفًا وأرقامًا فقط، حتى " + cfg.max_chars + " حرفًا.", "Use letters and numbers only, up to " + cfg.max_chars + ".")
          : t("تعذّرت الإضافة، حاول مرة أخرى.", "Couldn't add it. Try again."));
      });
    });
  }

  function addStyles() {
    var css = el("style");
    css.textContent =
      ".np-box{border:1px solid rgba(127,127,127,.25);border-radius:12px;padding:16px;margin:16px 0;display:grid;gap:14px;font-family:var(--font-main,inherit)}" +
      ".np-stage{position:relative;container-type:inline-size;border-radius:10px;overflow:hidden;background:rgba(127,127,127,.08)}" +
      ".np-stage img{display:block;width:100%;aspect-ratio:1;object-fit:cover}" +
      ".np-name{position:absolute;transform:translate(-50%,-50%);white-space:nowrap;line-height:1.2;pointer-events:none}" +
      ".np-name.np-sample{opacity:.55}" +
      ".np-field{display:grid;gap:6px;font-size:.9em;position:relative}" +
      ".np-input{font:inherit;font-size:1.05em;color:inherit;background:transparent;border:1px solid rgba(127,127,127,.35);border-radius:8px;padding:10px 12px;width:100%;box-sizing:border-box;min-height:44px}" +
      ".np-count{justify-self:end;opacity:.6;font-size:.8em}" +
      ".np-group{display:grid;gap:6px}.np-label{font-size:.9em}" +
      ".np-chips{display:flex;flex-wrap:wrap;gap:8px}" +
      ".np-chip{font:inherit;font-size:1.05em;color:inherit;cursor:pointer;min-height:40px;padding:4px 14px;border-radius:999px;border:1px solid rgba(127,127,127,.35);background:transparent}" +
      ".np-chip[aria-pressed=true]{border-color:var(--color-primary,#004d5b);box-shadow:0 0 0 2px var(--color-primary,#004d5b)}" +
      ".np-swatch{width:40px;padding:0;border-color:rgba(127,127,127,.5)}" +
      "salla-button:not(:defined){display:block;text-align:center;padding:10px;border-radius:8px;cursor:pointer;color:var(--color-primary-reverse,#fff);background:var(--color-primary,#004d5b)}";
    document.head.appendChild(css);
  }

  // ---------- start: only on products the merchant set up for printing ----------

  S.onReady(function () {
    if (!S.url.is_page("product.single")) return;
    var storeId = S.config.get("store.id");
    var productId = Number(S.config.get("page.id"));
    fetch(BASE + "/api/store/" + storeId + "/products/" + productId)
      .then(function (r) { return r.json(); })
      .then(function (cfg) {
        if (!cfg.enabled) return; // not set up, or the store's plan has ended: the normal product page stays
        loadFonts(cfg.fonts);
        addStyles();
        printBox(storeId, productId, cfg);
      })
      .catch(function () {}); // our server is down: leave the product page as it is
  });
})();
