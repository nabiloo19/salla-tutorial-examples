// Group Buying: the box on the product page. Paste this into your app's snippet in the Partners Portal.
(function () {
  var BASE = "https://your-server.example.com"; // your server's public URL, no slash at the end
  var S = window.salla; // the store's SDK (the snippet's own `salla` is scoped to the app)
  if (!S || !S.url.is_page("product.single")) return;

  var storeId = S.config.get("store.id");
  var productId = S.config.get("page.id");
  var groupId = new URLSearchParams(location.search).get("group");
  var ar = (document.documentElement.lang || "ar").indexOf("en") !== 0;
  var t = function (a, e) { return ar ? a : e; };
  var box, timer;

  // ---------- talking to our server ----------

  // The customer's Salla login token. Our server asks Salla who it belongs to.
  function token() {
    return S.config.isGuest() ? null : S.storage.get("token");
  }

  function get(path) {
    return fetch(BASE + "/api/store/" + storeId + path).then(function (r) { return r.json(); });
  }

  function post(path, body) {
    body.token = token();
    return fetch(BASE + "/api/store/" + storeId + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(function (r) {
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

  function button(label, onClick, fill) {
    var b = document.createElement("salla-button"); // the theme's own button
    b.setAttribute("width", "wide");
    if (fill) b.setAttribute("fill", fill);
    b.textContent = label;
    b.addEventListener("click", onClick);
    return b;
  }

  function money(n) {
    return Number(n).toLocaleString("en", { maximumFractionDigits: 2 }) + " " + t("ر.س", "SAR");
  }

  function left(endsAt) {
    var mins = Math.max(0, Math.round((endsAt - Date.now()) / 60000));
    var h = Math.floor(mins / 60), m = mins % 60;
    return t("الوقت المتبقي: " + (h ? h + " س " : "") + m + " د", "Time left: " + (h ? h + "h " : "") + m + "m");
  }

  function shareLink(id) {
    return location.origin + location.pathname + "?group=" + id;
  }

  function copy(text, message) {
    navigator.clipboard.writeText(text).then(function () { S.notify.success(message); });
  }

  function login() {
    S.event.emit("login::open"); // the theme's login window; the page reloads after login
  }

  // ---------- the box ----------

  function seats(g) {
    var row = el("div", "gb-seats");
    for (var i = 0; i < g.group_size; i++) {
      var seat = el("span", i < g.joined ? "gb-seat gb-seat-full" : "gb-seat");
      if (i < g.joined) seat.appendChild(el("i", "sicon-user"));
      row.appendChild(seat);
    }
    return row;
  }

  function header(deal) {
    var head = el("div", "gb-head");
    var icon = el("span", "gb-icon");
    icon.appendChild(el("i", "sicon-users"));
    var text = el("div");
    var price = el("div", "gb-price");
    price.appendChild(el("strong", "", money(deal.group_price)));
    price.appendChild(el("s", "", money(deal.regular_price)));
    text.appendChild(el("div", "gb-title", t("اشترِ مع أصدقائك بسعر أقل", "Buy with friends, pay less")));
    text.appendChild(price);
    head.appendChild(icon);
    head.appendChild(text);
    return head;
  }

  function render(deal, g, note) {
    clearInterval(timer);
    box.replaceChildren(header(deal));

    if (!g || g.status === "expired" || (g.status === "completed" && !g.member)) {
      // No group yet, or someone else's group that has ended.
      if (g && g.status === "expired") box.appendChild(el("p", "gb-note", t("انتهى وقت هذه المجموعة ولم يدفع أحد شيئاً. ابدأ مجموعتك الآن.", "This group ran out of time and nobody paid anything. Start your own.")));
      if (g && g.status === "completed") box.appendChild(el("p", "gb-note", t("اكتملت هذه المجموعة. ابدأ مجموعتك الآن.", "This group is full. Start your own.")));
      box.appendChild(el("p", "gb-text", t("ابدأ مجموعة وشارك الرابط. إذا اكتمل " + deal.group_size + " أشخاص خلال " + deal.hours + " ساعة يحصل كل واحد على سعر المجموعة. وإذا لم يكتمل العدد لا يدفع أحد شيئاً.",
        "Start a group and share the link. If " + deal.group_size + " people join within " + deal.hours + " hours, everyone gets the group price. If not, nobody pays anything.")));
      box.appendChild(token()
        ? button(t("ابدأ مجموعة", "Start a group"), startGroup)
        : button(t("سجّل دخولك لتبدأ مجموعة", "Log in to start a group"), login));
      return;
    }

    if (g.status === "completed") {
      var done = el("div", "gb-done");
      done.appendChild(el("strong", "", t("اكتملت المجموعة!", "The group is full!")));
      if (g.coupon) {
        done.appendChild(el("span", "", t("كود سعر المجموعة لك وحدك، استخدمه مرة واحدة في السلة على هذا المنتج خلال 7 أيام:", "Your own group price code. Use it once in the cart for this product within 7 days:")));
        var code = el("div", "gb-code", g.coupon);
        box.appendChild(done);
        box.appendChild(code);
        box.appendChild(button(t("انسخ الكود", "Copy code"), function () { copy(g.coupon, t("تم نسخ الكود", "Code copied")); }));
      } else {
        done.appendChild(el("span", "", t("نجهّز كودك الآن، حدّث الصفحة بعد قليل.", "We're preparing your code. Refresh the page in a moment.")));
        box.appendChild(done);
      }
      return;
    }

    // An open group.
    box.appendChild(seats(g));
    var status = el("div", "gb-status");
    status.appendChild(el("strong", "", t(g.joined + " من " + g.group_size, g.joined + " of " + g.group_size)));
    var clock = el("span", "", left(g.ends_at));
    status.appendChild(clock);
    box.appendChild(status);
    timer = setInterval(function () {
      if (Date.now() >= g.ends_at) return location.reload();
      clock.textContent = left(g.ends_at);
    }, 30000);
    if (note) box.appendChild(el("p", "gb-note", note));

    if (g.member) {
      var link = shareLink(g.id);
      var message = t("انضم لمجموعتي ونشتري بسعر " + money(g.group_price) + " بدل " + money(g.regular_price) + ": ", "Join my group and we all pay " + money(g.group_price) + ": ");
      box.appendChild(el("p", "gb-text", t("أنت في المجموعة. شارك الرابط ليكتمل العدد قبل انتهاء الوقت.", "You're in. Share the link so the group fills in time.")));
      var wa = button(t("شارك على واتساب", "Share on WhatsApp"), function () {
        window.open("https://wa.me/?text=" + encodeURIComponent(message + link), "_blank", "noopener");
      });
      var cp = button(t("انسخ رابط المجموعة", "Copy group link"), function () { copy(link, t("تم نسخ الرابط", "Link copied")); }, "outline");
      box.appendChild(wa);
      box.appendChild(cp);
    } else {
      box.appendChild(token()
        ? button(t("انضم لهذه المجموعة", "Join this group"), joinGroup)
        : button(t("سجّل دخولك لتنضم", "Log in to join"), login));
    }
  }

  // ---------- actions ----------

  var deal;

  function handle(g) {
    if (g.httpStatus === 401) return login(); // the login token has expired: log in again
    if (g.id && g.id !== groupId) {
      groupId = g.id;
      history.replaceState(null, "", shareLink(g.id)); // the address bar now holds the share link
    }
    var note = g.error === "completed" ? t("سبقك آخر شخص واكتملت المجموعة.", "Someone took the last seat.") : "";
    render(deal, g.id ? g : null, note);
  }

  function startGroup() {
    post("/groups", { product_id: productId }).then(handle);
  }

  function joinGroup() {
    post("/groups/" + groupId + "/join", {}).then(handle);
  }

  function addStyles() {
    var css = el("style");
    css.textContent =
      ".gb-box{border:1px solid rgba(127,127,127,.25);border-radius:12px;padding:16px;margin:16px 0;display:grid;gap:12px;font-family:var(--font-main,inherit);background:rgba(127,127,127,.04)}" +
      ".gb-head{display:flex;gap:12px;align-items:center}" +
      ".gb-icon{width:44px;height:44px;border-radius:50%;display:grid;place-items:center;flex:none;color:var(--color-primary,#004d5b);background:color-mix(in srgb,var(--color-primary,#004d5b) 12%,transparent);font-size:20px}" +
      ".gb-title{font-weight:700}" +
      ".gb-price{display:flex;gap:8px;align-items:baseline}.gb-price strong{color:var(--color-primary,#004d5b);font-size:1.15em}.gb-price s{opacity:.6;font-size:.9em}" +
      ".gb-text,.gb-note{margin:0;font-size:.9em;opacity:.85;line-height:1.7}.gb-note{opacity:1;font-weight:600}" +
      ".gb-seats{display:flex;gap:6px;flex-wrap:wrap}" +
      ".gb-seat{width:34px;height:34px;border-radius:50%;border:2px dashed rgba(127,127,127,.45);display:grid;place-items:center}" +
      ".gb-seat-full{border:0;background:var(--color-primary,#004d5b);color:var(--color-primary-reverse,#fff)}" +
      ".gb-status{display:flex;justify-content:space-between;gap:8px;font-size:.95em}.gb-status span{opacity:.75}" +
      ".gb-done{display:grid;gap:4px}.gb-done strong{color:var(--color-primary,#004d5b);font-size:1.1em}" +
      ".gb-code{font:700 1.3em/1 monospace;letter-spacing:.12em;text-align:center;padding:14px;border:2px dashed var(--color-primary,#004d5b);border-radius:10px;direction:ltr}";
    document.head.appendChild(css);
  }

  // ---------- start ----------

  get("/products/" + productId).then(function (res) {
    if (!res.deal) return; // no group deal on this product
    deal = res.deal;
    addStyles();
    box = el("section", "gb-box");
    box.setAttribute("aria-label", t("الشراء الجماعي", "Group buying"));
    var anchor = document.querySelector("salla-add-product-button");
    var form = anchor && anchor.closest("form");
    if (form) form.parentNode.insertBefore(box, form);
    else (document.querySelector("main") || document.body).prepend(box);

    if (!groupId) return render(deal, null);
    var ask = token() ? post("/groups/" + groupId + "/me", {}) : get("/groups/" + groupId);
    ask.then(function (g) {
      if (g.httpStatus === 401) return get("/groups/" + groupId).then(function (pub) { render(deal, pub.id ? pub : null); });
      render(deal, g.id ? g : null);
    });
  }).catch(function () { /* our server is down: show nothing rather than a broken box */ });
})();
