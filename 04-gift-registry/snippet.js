// Gift Registry: the store side. Paste this into your app's snippet in the Partners Portal.
(function () {
  // Runs on every store page. On a product page it adds "Add to my gift list"; on any page
  // opened with ?gift_list=<id> it shows that gift list. Change BASE to your server's address.
  var BASE = "https://your-server.example.com"; // your server's public URL, no slash at the end
  var S = window.salla; // the store's SDK (the snippet's own `salla` is scoped to the app)
  if (!S) return;

  var ar = (document.documentElement.lang || "ar").indexOf("en") !== 0;
  var t = function (a, e) { return ar ? a : e; };
  var storeId, listId;

  // ---------- talking to our server ----------

  // The customer's Salla login token. Our server asks Salla who it belongs to.
  function token() {
    return S.config.isGuest() ? null : S.storage.get("token");
  }

  function call(path, body) {
    var options = body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.assign({ token: token() }, body)) } : {};
    return fetch(BASE + "/api/store/" + storeId + path, options).then(function (r) {
      return r.json().then(function (data) { data.httpStatus = r.status; return data; });
    });
  }

  // ---------- small helpers ----------

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function icon(name) { return el("i", "sicon-" + name); }

  function button(label, onClick, fill) {
    var b = document.createElement("salla-button"); // the theme's own button
    b.setAttribute("width", "wide");
    if (fill) b.setAttribute("fill", fill);
    b.textContent = label;
    b.addEventListener("click", onClick);
    return b;
  }

  function money(n) {
    return S.money ? S.money(n) : Number(n).toLocaleString() + " " + t("ر.س", "SAR");
  }

  function login() {
    S.event.dispatch("login::open"); // the theme's login window; the page reloads after login
  }

  function listLink(id) {
    var home = String(S.config.get("store.url") || location.origin).replace(/\/$/, "");
    return home + "/?gift_list=" + id;
  }

  function share(list) {
    var link = listLink(list.id);
    var text = t("هذه قائمة هداياي في " + document.title + "، اختر هدية لم يشترها أحد بعد: ", "Here is my gift list, pick a gift nobody has bought yet: ");
    var row = el("div", "gr-actions");
    row.appendChild(button(t("واتساب", "WhatsApp"), function () {
      window.open("https://wa.me/?text=" + encodeURIComponent(text + link), "_blank", "noopener");
    }));
    row.appendChild(button(t("انسخ الرابط", "Copy link"), function () {
      navigator.clipboard.writeText(link).then(function () { S.notify.success(t("تم نسخ الرابط", "Link copied")); });
    }, "outline"));
    return row;
  }

  function occasionLabel(o) {
    return o === "baby" ? t("مولود جديد", "New baby") : t("زواج", "Wedding");
  }

  var errors = {
    has_options: t("هذا المنتج له خيارات (مقاس أو لون)، اختر منتجاً بدون خيارات.", "This product has options (size or color). Pick a product without options."),
    already_bought: t("سبقك أحدهم واشترى هذه الهدية.", "Someone already bought this gift."),
    being_bought: t("أحدهم يشتري هذه الهدية الآن. جرّب هدية أخرى.", "Someone is buying this gift right now. Try another one."),
  };
  function fail(res) {
    if (res.httpStatus === 401) return login(); // the login token has expired: log in again
    S.notify.error(errors[res.error] || t("حدث خطأ، حاول مرة أخرى.", "Something went wrong. Try again."));
  }

  // ---------- the gift list page (any page opened with ?gift_list=...) ----------

  function itemCard(list, item, rerender) {
    var card = el("article", "gr-item");
    if (item.image) { // some products have no picture
      var img = el("img");
      img.src = item.image;
      img.alt = item.name;
      img.loading = "lazy";
      card.appendChild(img);
    }
    var body = el("div", "gr-item-body");
    body.appendChild(el("h3", "gr-item-name", item.name));
    if (item.price != null) {
      var price = el("div", "gr-price");
      price.innerHTML = money(item.price); // salla.money() returns HTML: the riyal sign is an icon
      body.appendChild(price);
    }

    var done = item.bought >= item.wanted;
    var badge = el("span", "gr-badge" + (done ? " gr-badge-done" : ""));
    badge.appendChild(icon(done ? "check" : "gift"));
    badge.appendChild(document.createTextNode(" " + (done
      ? t("تم شراؤها", "Bought")
      : item.wanted > 1 ? t("تم شراء " + item.bought + " من " + item.wanted, item.bought + " of " + item.wanted + " bought") : t("لم تُشترَ بعد", "Not bought yet"))));
    body.appendChild(badge);

    if (list.mine) {
      if (!item.bought) body.appendChild(button(t("إزالة", "Remove"), function () {
        call("/my-list/items/" + item.id + "/remove", {}).then(function (res) { res.list ? rerender(res.list) : fail(res); });
      }, "outline"));
    } else if (item.my_hold) {
      body.appendChild(button(t("في سلتك، أكمل الطلب", "In your cart, check out"), function () { location.href = S.url.get("cart"); }));
    } else if (!done && item.left > 0) {
      body.appendChild(button(t("اشترِ هذه الهدية", "Buy this gift"), function () { buyGift(list, item, rerender); }));
    } else if (!done) {
      body.appendChild(el("p", "gr-note", t("أحدهم يشتريها الآن", "Someone is buying it now")));
    }
    card.appendChild(body);
    return card;
  }

  function renderList(box, list) {
    var rerender = function (l) { renderList(box, l); };
    box.replaceChildren();
    var head = el("header", "gr-head");
    var badge = el("span", "gr-icon");
    badge.appendChild(icon(list.occasion === "baby" ? "gifts" : "hearts"));
    head.appendChild(badge);
    var text = el("div");
    text.appendChild(el("span", "gr-kicker", t("قائمة هدايا", "Gift list") + " · " + occasionLabel(list.occasion)));
    text.appendChild(el("h2", "gr-title", list.title));
    var bought = list.items.filter(function (i) { return i.bought >= i.wanted; }).length;
    text.appendChild(el("p", "gr-text", list.mine
      ? t("هذه قائمتك. شارك الرابط مع من تحب.", "This is your list. Share the link with the people you love.")
      : t("اختر هدية لـ" + list.owner_name + " لم يشترها أحد بعد. تم شراء " + bought + " من " + list.items.length + ".",
          "Pick a gift for " + list.owner_name + " that nobody has bought yet. " + bought + " of " + list.items.length + " bought.")));
    head.appendChild(text);
    box.appendChild(head);
    if (list.mine) box.appendChild(share(list));

    if (!list.items.length) {
      box.appendChild(el("p", "gr-note", list.mine
        ? t("قائمتك فارغة. افتح أي منتج واضغط «أضف إلى قائمة هداياي».", "Your list is empty. Open any product and press \"Add to my gift list\".")
        : t("لم تُضف هدايا لهذه القائمة بعد.", "No gifts on this list yet.")));
      return;
    }
    var grid = el("div", "gr-grid");
    list.items.forEach(function (item) { grid.appendChild(itemCard(list, item, rerender)); });
    box.appendChild(grid);
  }

  function buyGift(list, item, rerender) {
    if (!token()) return login();
    call("/lists/" + list.id + "/items/" + item.id + "/hold", {}).then(function (res) {
      if (!res.notes) {
        if (res.list) rerender(res.list);
        return fail(res);
      }
      // The note rides on the cart item. Salla sends it back to our server in order.created.
      return S.cart.addItem({ id: res.product_id, quantity: 1, notes: res.notes }).then(function () {
        location.href = S.url.get("cart");
      });
    }).catch(function () { S.notify.error(t("تعذّرت إضافة الهدية إلى السلة.", "Couldn't add the gift to your cart.")); });
  }

  function showList() {
    var box = el("section", "gr-box gr-page");
    box.setAttribute("aria-label", t("قائمة الهدايا", "Gift list"));
    var main = document.querySelector("main") || document.body;
    main.prepend(box);
    box.appendChild(el("p", "gr-note", t("جارٍ تحميل القائمة…", "Loading the list…")));
    var ask = token() ? call("/lists/" + listId + "/view", {}) : call("/lists/" + listId);
    ask.then(function (res) {
      if (res.httpStatus === 401) return call("/lists/" + listId); // stale login: show the public view
      return res;
    }).then(function (res) {
      if (!res.items) return box.replaceChildren(el("p", "gr-note", t("لم نجد هذه القائمة. تأكد من الرابط.", "We couldn't find this list. Check the link.")));
      renderList(box, res);
      box.scrollIntoView({ behavior: "smooth", block: "start" });
    }).catch(function () {
      box.replaceChildren(el("p", "gr-note", t("تعذّر تحميل القائمة، حدّث الصفحة بعد قليل.", "Couldn't load the list. Refresh the page in a moment.")));
    });
  }

  // ---------- the product page: "Add to my gift list" ----------

  function productBox(productId) {
    var box = el("section", "gr-box");
    box.setAttribute("aria-label", t("قائمة الهدايا", "Gift list"));
    var anchor = document.querySelector("salla-add-product-button");
    var form = anchor && anchor.closest("form");
    if (form) form.after(box);
    else (document.querySelector("main") || document.body).appendChild(box);

    function header(sub) {
      var head = el("div", "gr-head");
      var badge = el("span", "gr-icon");
      badge.appendChild(icon("gift"));
      head.appendChild(badge);
      var text = el("div");
      text.appendChild(el("div", "gr-title-sm", t("قائمة الهدايا", "Gift list")));
      text.appendChild(el("p", "gr-text", sub));
      head.appendChild(text);
      return head;
    }

    function render(state) {
      box.replaceChildren();
      if (!token() || state.loggedOut) {
        box.appendChild(header(t("زواج أو مولود قريب؟ اجمع الهدايا التي تتمناها في قائمة واحدة وشاركها.", "A wedding or a new baby? Collect the gifts you want in one list and share it.")));
        box.appendChild(button(t("سجّل دخولك لتبدأ قائمتك", "Log in to start your list"), login));
        return;
      }
      var list = state.list;
      if (!list) return renderCreate();
      var item = list.items.filter(function (i) { return i.product_id === productId; })[0];
      if (item) {
        box.appendChild(header(t("هذا المنتج في قائمتك «" + list.title + "»", "This product is on your list \"" + list.title + "\"")));
        box.appendChild(button(t("عرض قائمتي", "View my list"), function () { location.href = listLink(list.id); }, "outline"));
        return;
      }
      box.appendChild(header(t("أضفه إلى قائمتك «" + list.title + "»", "Add it to your list \"" + list.title + "\"")));
      var qty = el("label", "gr-field");
      qty.appendChild(el("span", "", t("كم قطعة تحتاج؟", "How many do you need?")));
      var input = el("input", "gr-input");
      input.type = "number"; input.min = "1"; input.max = "20"; input.value = "1";
      qty.appendChild(input);
      box.appendChild(qty);
      box.appendChild(button(t("أضف إلى قائمة هداياي", "Add to my gift list"), function () {
        call("/my-list/items", { product_id: productId, wanted: Number(input.value) || 1 }).then(function (res) {
          if (!res.list) return fail(res);
          S.notify.success(t("أُضيف المنتج إلى قائمتك", "Added to your list"));
          render(res);
        });
      }));
    }

    function renderCreate() {
      box.appendChild(header(t("أنشئ قائمة هداياك، ثم أضف لها ما تحب من المتجر.", "Create your gift list, then add anything you like from the store.")));
      var occasion = "wedding";
      var chips = el("div", "gr-chips");
      ["wedding", "baby"].forEach(function (o) {
        var chip = el("button", "gr-chip", occasionLabel(o));
        chip.type = "button";
        chip.setAttribute("aria-pressed", String(o === occasion));
        chip.addEventListener("click", function () {
          occasion = o;
          chips.querySelectorAll(".gr-chip").forEach(function (c) { c.setAttribute("aria-pressed", String(c === chip)); });
        });
        chips.appendChild(chip);
      });
      box.appendChild(chips);
      var field = el("label", "gr-field");
      field.appendChild(el("span", "", t("اسم القائمة", "List name")));
      var input = el("input", "gr-input");
      input.maxLength = 60;
      input.placeholder = t("مثال: زواج سارة وأحمد", "e.g. Sara and Ahmed's wedding");
      field.appendChild(input);
      box.appendChild(field);
      box.appendChild(button(t("أنشئ القائمة وأضف هذا المنتج", "Create the list and add this product"), function () {
        if (input.value.trim().length < 2) return input.focus();
        call("/my-list/create", { title: input.value, occasion: occasion }).then(function (res) {
          if (!res.list) return fail(res);
          return call("/my-list/items", { product_id: productId, wanted: 1 }).then(function (r) {
            if (!r.list) { fail(r); return render(res); }
            S.notify.success(t("أُنشئت قائمتك وأُضيف المنتج", "Your list is ready and the product is on it"));
            render(r);
          });
        });
      }));
    }

    if (!token()) return render({});
    call("/my-list", {}).then(function (res) {
      if (res.httpStatus === 401) return render({ loggedOut: true }); // the login token has expired
      if (res.httpStatus === 200) render(res);
      else box.remove();
    }).catch(function () { box.remove(); }); // our server is down: show nothing rather than a broken box
  }

  function addStyles() {
    var css = el("style");
    css.textContent =
      ".gr-box{border:1px solid rgba(127,127,127,.25);border-radius:12px;padding:16px;margin:16px 0;display:grid;gap:12px;font-family:var(--font-main,inherit);background:rgba(127,127,127,.04)}" +
      ".gr-page{margin:16px auto;max-width:1200px;box-sizing:border-box}" +
      ".gr-head{display:flex;gap:12px;align-items:flex-start}" +
      ".gr-icon{width:44px;height:44px;border-radius:50%;display:grid;place-items:center;flex:none;color:var(--color-primary,#004d5b);background:color-mix(in srgb,var(--color-primary,#004d5b) 12%,transparent);font-size:20px}" +
      ".gr-kicker{font-size:.8em;opacity:.7}.gr-title{margin:2px 0 4px;font-size:1.3em;font-weight:700}.gr-title-sm{font-weight:700}" +
      ".gr-text,.gr-note{margin:0;font-size:.9em;opacity:.85;line-height:1.7}.gr-note{opacity:.7}" +
      ".gr-actions{display:grid;grid-template-columns:1fr 1fr;gap:8px}" +
      ".gr-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:12px}" +
      "@media (max-width:480px){.gr-grid{grid-template-columns:1fr 1fr;gap:8px}.gr-item-body{padding:10px}}" +
      ".gr-item{border:1px solid rgba(127,127,127,.2);border-radius:10px;overflow:hidden;display:flex;flex-direction:column;background:rgba(127,127,127,.03)}" +
      ".gr-item img{width:100%;aspect-ratio:1;object-fit:cover;background:rgba(127,127,127,.1)}" +
      ".gr-item-body{padding:12px;display:grid;gap:8px;flex:1;align-content:start}" +
      ".gr-item-name{margin:0;font-size:.95em;font-weight:600;line-height:1.5}" +
      ".gr-price{color:var(--color-primary,#004d5b);font-weight:700}" +
      ".gr-badge{justify-self:start;font-size:.8em;padding:3px 10px;border-radius:999px;background:rgba(127,127,127,.12)}" +
      ".gr-badge-done{color:var(--color-primary-reverse,#fff);background:var(--color-primary,#004d5b)}" +
      ".gr-field{display:grid;gap:6px;font-size:.9em}" +
      ".gr-input{font:inherit;color:inherit;background:transparent;border:1px solid rgba(127,127,127,.35);border-radius:8px;padding:10px 12px;width:100%;box-sizing:border-box}" +
      ".gr-chips{display:flex;gap:8px}" +
      ".gr-chip{font:inherit;color:inherit;cursor:pointer;padding:8px 16px;border-radius:999px;border:1px solid rgba(127,127,127,.35);background:transparent}" +
      ".gr-chip[aria-pressed=true]{border-color:var(--color-primary,#004d5b);color:var(--color-primary,#004d5b);background:color-mix(in srgb,var(--color-primary,#004d5b) 10%,transparent);font-weight:600}" +
      "salla-button:not(:defined){display:block;text-align:center;padding:10px;border-radius:8px;cursor:pointer;color:var(--color-primary-reverse,#fff);background:var(--color-primary,#004d5b)}" +
      "salla-button[fill=outline]:not(:defined){color:var(--color-primary,#004d5b);background:transparent;border:1px solid currentColor}";
    document.head.appendChild(css);
  }

  // ---------- start ----------

  S.onReady(function () {
    storeId = S.config.get("store.id");
    listId = new URLSearchParams(location.search).get("gift_list");
    if (listId && !/^[0-9A-F]{10}$/.test(listId)) listId = null;
    if (listId) { addStyles(); return showList(); }
    if (S.url.is_page("product.single")) { addStyles(); productBox(Number(S.config.get("page.id"))); }
  });
})();
