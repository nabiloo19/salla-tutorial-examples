// Wholesale Quick Order: the store side. Paste this into your app's snippet in the Partners Portal.
(function () {
  var BASE = "https://your-server.example.com"; // your server's public URL, no slash at the end
  var S = window.salla; // the store's SDK (the snippet's own `salla` is scoped to the app)
  if (!S || S.config.isGuest()) return; // wholesale customers are logged in

  var storeId = S.config.get("store.id");
  var token = S.storage.get("token"); // the customer's login token: our server asks Salla whose it is
  if (!storeId || !token) return;

  var ar = (document.documentElement.lang || "ar").indexOf("en") !== 0;
  var t = function (a, e) { return ar ? a : e; };
  var cacheKey = "wqo:" + storeId + ":" + S.config.get("user.id");

  // ---------- small helpers ----------

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function icon(name) { return el("i", "sicon-" + name); }

  function money(n) { return S.money ? S.money(n) : Number(n).toFixed(2) + " " + t("ر.س", "SAR"); }

  function num(n) { return S.helpers && S.helpers.number ? S.helpers.number(n) : String(n); }

  // "١٢" typed on an Arabic keyboard counts as 12
  function toLatin(text) {
    return String(text).replace(/[٠-٩۰-۹]/g, function (d) { return String("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹".indexOf(d) % 10); });
  }

  function post(path) {
    return fetch(BASE + "/api/store/" + storeId + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: token }),
    }).then(function (r) {
      return r.json().then(function (body) { body.httpStatus = r.status; return body; });
    });
  }

  function remember(allowed) {
    try { sessionStorage.setItem(cacheKey, JSON.stringify({ allowed: allowed, at: Date.now() })); } catch (e) { /* private mode */ }
  }

  function remembered() {
    try {
      var v = JSON.parse(sessionStorage.getItem(cacheKey) || "null");
      return v && Date.now() - v.at < 10 * 60000 ? v.allowed : null;
    } catch (e) { return null; }
  }

  // Follow the store's own colors: a dark page gets the dark palette.
  function pageIsDark() {
    var c = (getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g) || []).map(Number);
    if (c.length < 3 || c[3] === 0) return false;
    return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] < 128;
  }

  // ---------- the order: quantities, errors, totals ----------

  var data = null;        // { minimum: { type, value }, products: [...] } from our server
  var qty = {};           // line key -> quantity
  var lineError = {};     // line key -> message from the store, after "Add all"
  var added = {};         // line key -> true once it is in the cart
  var cells = {};         // line key -> { cell, input, note }
  var busy = false;
  var ui = {};

  function eachLine(fn) {
    data.products.forEach(function (p) { p.lines.forEach(function (line) { fn(p, line); }); });
  }

  // A problem we can see before calling the cart: more than the stock, or more than the per-order limit.
  function problem(p, line) {
    var q = qty[line.key] || 0;
    if (q > 0 && line.stock !== null && q > line.stock) {
      return line.stock === 0 ? t("نفدت الكمية", "Out of stock") : t("المتوفر " + num(line.stock) + " فقط", "Only " + line.stock + " left");
    }
    if (p.max_per_order) {
      var sum = p.lines.reduce(function (s, l) { return s + (qty[l.key] || 0); }, 0);
      if (q > 0 && sum > p.max_per_order) return t("الحد الأقصى لهذا المنتج " + num(p.max_per_order) + " في الطلب", "Max " + p.max_per_order + " per order");
    }
    return lineError[line.key] || "";
  }

  function totals() {
    var pieces = 0, amount = 0, problems = 0;
    eachLine(function (p, line) {
      var q = qty[line.key] || 0;
      pieces += q;
      amount += q * line.price;
      if (q > 0 && problem(p, line)) problems++;
    });
    var m = data.minimum;
    var reached = m.type === "quantity" ? pieces >= m.value : amount >= m.value;
    var progress = Math.min(1, (m.type === "quantity" ? pieces : amount) / m.value);
    return { pieces: pieces, amount: Math.round(amount * 100) / 100, problems: problems, reached: reached, progress: progress };
  }

  function ruleText() {
    var m = data.minimum;
    return t("الحد الأدنى للطلب: ", "Minimum order: ") + (m.type === "quantity" ? num(m.value) + t(" قطعة", " pieces") : money(m.value));
  }

  function refresh() {
    eachLine(function (p, line) {
      var c = cells[line.key];
      if (!c) return;
      var msg = problem(p, line);
      c.cell.classList.toggle("wqo-has-error", Boolean(msg) && (qty[line.key] || 0) > 0);
      c.cell.classList.toggle("wqo-done", Boolean(added[line.key]) && !(qty[line.key] > 0));
      c.note.textContent = msg && (qty[line.key] || 0) > 0 ? msg
        : added[line.key] && !(qty[line.key] > 0) ? t("أضيف إلى السلة", "In your cart")
        : line.stock === null ? "" : line.stock === 0 ? t("نفدت الكمية", "Out of stock") : t("متوفر " + num(line.stock), line.stock + " in stock");
    });

    var s = totals(), m = data.minimum;
    ui.sum.textContent = num(s.pieces) + t(" قطعة", " pieces");
    ui.amount.textContent = money(s.amount);
    ui.bar.style.width = Math.round(s.progress * 100) + "%";
    ui.track.classList.toggle("wqo-reached", s.reached);
    if (s.problems) ui.hint.textContent = t("صحح المنتجات المظللة بالأحمر أولًا", "Fix the lines marked in red first");
    else if (!s.reached) {
      var left = m.type === "quantity" ? num(Math.ceil(m.value - s.pieces)) + t(" قطعة", " pieces") : money(Math.round((m.value - s.amount) * 100) / 100);
      ui.hint.textContent = t("أضف " + left + " لتصل إلى الحد الأدنى", "Add " + left + " to reach the minimum");
    } else ui.hint.textContent = t("وصلت إلى الحد الأدنى، أضف طلبك إلى السلة", "Minimum reached, add your order to the cart");

    var ready = s.pieces > 0 && !s.problems && s.reached && !busy;
    if (ready) ui.add.removeAttribute("disabled"); else ui.add.setAttribute("disabled", "");
    ui.add.setAttribute("aria-disabled", String(!ready));
  }

  function setQty(key, value) {
    var q = parseInt(toLatin(value), 10);
    qty[key] = isNaN(q) || q < 0 ? 0 : Math.min(q, 99999);
    delete lineError[key]; // a changed line gets a fresh chance
    cells[key].input.value = qty[key] ? String(qty[key]) : "";
    refresh();
  }

  // ---------- the table ----------

  function lineCell(p, line) {
    var cell = el("div", "wqo-line" + (line.stock === 0 ? " wqo-out" : ""));
    var top = el("div", "wqo-line-top");
    top.appendChild(el("span", "wqo-line-label", line.label || t("الكمية", "Quantity")));
    top.appendChild(el("span", "wqo-line-price", money(line.price)));

    var stepper = el("div", "wqo-stepper");
    var minus = el("button", "wqo-step");
    var plus = el("button", "wqo-step");
    var input = el("input", "wqo-qty");
    minus.type = plus.type = "button";
    minus.appendChild(icon("minus"));
    plus.appendChild(icon("add"));
    minus.setAttribute("aria-label", t("أنقص", "Less"));
    plus.setAttribute("aria-label", t("زد", "More"));
    input.setAttribute("inputmode", "numeric");
    input.setAttribute("aria-label", p.name + (line.label ? " " + line.label : ""));
    input.placeholder = "0";
    input.value = qty[line.key] ? String(qty[line.key]) : "";
    if (line.stock === 0) { input.disabled = minus.disabled = plus.disabled = true; }
    minus.addEventListener("click", function () { setQty(line.key, (qty[line.key] || 0) - 1); });
    plus.addEventListener("click", function () { setQty(line.key, (qty[line.key] || 0) + 1); });
    input.addEventListener("input", function () { setQty(line.key, input.value); });
    stepper.appendChild(plus);
    stepper.appendChild(input);
    stepper.appendChild(minus);

    var note = el("small", "wqo-line-note");
    cell.appendChild(top);
    cell.appendChild(stepper);
    cell.appendChild(note);
    cells[line.key] = { cell: cell, input: input, note: note };
    return cell;
  }

  function productBlock(p) {
    var box = el("section", "wqo-product");
    var head = el("div", "wqo-product-head");
    var img = el("img", "wqo-thumb");
    img.alt = "";
    img.loading = "lazy";
    if (p.image) img.src = p.image;
    var name = el("a", "wqo-product-name", p.name);
    if (p.url) { name.href = p.url; name.target = "_blank"; name.rel = "noopener"; }
    head.appendChild(img);
    head.appendChild(name);
    var lines = el("div", "wqo-lines");
    p.lines.forEach(function (line) { lines.appendChild(lineCell(p, line)); });
    box.appendChild(head);
    box.appendChild(lines);
    return box;
  }

  function showList(filter) {
    cells = {};
    ui.list.replaceChildren();
    var words = String(filter || "").trim().toLowerCase();
    var shown = data.products.filter(function (p) { return !words || p.name.toLowerCase().indexOf(words) !== -1; });
    if (!data.products.length) ui.list.appendChild(el("p", "wqo-empty", t("لا توجد منتجات متاحة للطلب السريع الآن.", "No products are available for quick order right now.")));
    else if (!shown.length) ui.list.appendChild(el("p", "wqo-empty", t("لا يوجد منتج بهذا الاسم.", "No product matches your search.")));
    shown.forEach(function (p) { ui.list.appendChild(productBlock(p)); });
    refresh();
  }

  // ---------- adding everything to the cart ----------

  function cartMessage(err) {
    var body = err && err.response && err.response.data;
    var msg = (body && body.error && body.error.message) || (typeof err === "string" ? err : "");
    if (/options are not valid/i.test(msg)) msg = t("اختر خيارات هذا المنتج من صفحته", "Choose this product's options on its page");
    return msg || t("تعذرت إضافة هذا المنتج", "Could not add this product");
  }

  function addAll() {
    var s = totals();
    if (busy || !s.reached || s.problems || !s.pieces) return; // the minimum is checked here too, not only on the button
    busy = true;
    ui.add.setAttribute("loading", "");
    refresh();

    var todo = [];
    eachLine(function (p, line) { if (qty[line.key] > 0) todo.push({ p: p, line: line, q: qty[line.key] }); });
    var failed = 0;

    // One line at a time: the first add creates the cart, the rest join it.
    var run = function () {
      return todo.reduce(function (chain, item) {
        return chain.then(function () {
          var payload = { id: item.p.id, quantity: item.q };
          if (item.line.options) payload.options = item.line.options;
          return S.cart.addItem(payload).then(function () {
            added[item.line.key] = true;
            qty[item.line.key] = 0;
            if (cells[item.line.key]) cells[item.line.key].input.value = "";
          }, function (err) {
            failed++;
            lineError[item.line.key] = cartMessage(err);
          });
        });
      }, Promise.resolve());
    };
    // Quiet mode: one summary message from us instead of one toast per line from the store.
    var quiet = S.api && S.api.withoutNotifier ? S.api.withoutNotifier(run) : run();

    quiet.then(function () {
      busy = false;
      ui.add.removeAttribute("loading");
      refresh();
      if (!failed) return showDone(todo.length);
      S.notify.error(t("أضيف " + num(todo.length - failed) + " من " + num(todo.length) + ". راجع المنتجات المظللة بالأحمر.",
        "Added " + (todo.length - failed) + " of " + todo.length + ". Check the lines marked in red."));
    });
  }

  function showDone(count) {
    var done = el("div", "wqo-done-panel");
    var badge = el("span", "wqo-done-icon");
    badge.appendChild(icon("check"));
    done.appendChild(badge);
    done.appendChild(el("h3", "", t("أضفنا طلبك إلى السلة", "Your order is in the cart")));
    done.appendChild(el("p", "", t(num(count) + " منتجات جاهزة لإتمام الطلب.", count + " lines are ready for checkout.")));
    var go = el("salla-button", "", t("اذهب إلى السلة", "Go to cart"));
    go.setAttribute("width", "wide");
    go.addEventListener("click", function () { location.href = S.url.get("cart"); });
    var more = el("salla-button", "", t("متابعة الطلب", "Keep ordering"));
    more.setAttribute("width", "wide");
    more.setAttribute("fill", "outline");
    more.addEventListener("click", function () { done.remove(); });
    done.appendChild(go);
    done.appendChild(more);
    ui.sheet.appendChild(done);
  }

  // ---------- the sheet ----------

  function close() {
    if (!ui.root) return;
    ui.root.remove();
    ui = {};
    document.documentElement.style.overflow = "";
    document.removeEventListener("keydown", onKey);
    if (fab) fab.focus();
  }

  function onKey(e) { if (e.key === "Escape") close(); }

  function message(text, retry) {
    ui.list.replaceChildren(el("p", "wqo-empty", text));
    if (retry) {
      var again = el("salla-button", "", t("حاول مرة أخرى", "Try again"));
      again.setAttribute("fill", "outline");
      again.addEventListener("click", load);
      ui.list.appendChild(again);
    }
  }

  function load() {
    message(t("نحمّل منتجات الجملة...", "Loading wholesale products..."));
    post("/catalog").then(function (res) {
      if (!ui.root) return;
      if (res.httpStatus === 403) { remember(false); return message(t("طلب الجملة متاح لعملاء الجملة فقط.", "Quick order is for wholesale customers only.")); }
      if (!res.allowed) return message(t("تعذر تحميل المنتجات.", "Could not load the products."), true);
      data = res;
      ui.rule.textContent = ruleText();
      ui.foot.hidden = false;
      showList(ui.search.value);
    }).catch(function () {
      if (ui.root) message(t("تعذر تحميل المنتجات. تحقق من اتصالك.", "Could not load the products. Check your connection."), true);
    });
  }

  function open() {
    if (ui.root) return;
    var root = el("div", "wqo-root" + (pageIsDark() ? " wqo-dark" : ""));
    root.dir = ar ? "rtl" : "ltr";
    var backdrop = el("div", "wqo-backdrop");
    backdrop.addEventListener("click", close);
    var sheet = el("div", "wqo-sheet");
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    sheet.setAttribute("aria-labelledby", "wqo-title");

    var head = el("header", "wqo-head");
    var titles = el("div");
    var title = el("h2", "wqo-title", t("طلب الجملة السريع", "Wholesale quick order"));
    title.id = "wqo-title";
    var rule = el("p", "wqo-rule");
    titles.appendChild(title);
    titles.appendChild(rule);
    var x = el("button", "wqo-close");
    x.type = "button";
    x.setAttribute("aria-label", t("إغلاق", "Close"));
    x.appendChild(icon("cancel"));
    x.addEventListener("click", close);
    head.appendChild(titles);
    head.appendChild(x);

    var searchBox = el("label", "wqo-search");
    searchBox.appendChild(icon("search"));
    var search = el("input");
    search.type = "search";
    search.placeholder = t("ابحث عن منتج", "Search products");
    search.setAttribute("aria-label", search.placeholder);
    search.addEventListener("input", function () { if (data) showList(search.value); });
    searchBox.appendChild(search);

    var list = el("div", "wqo-list");

    var foot = el("footer", "wqo-foot");
    foot.hidden = true;
    var sumRow = el("div", "wqo-sum");
    var sum = el("strong");
    var amount = el("span");
    sumRow.appendChild(sum);
    sumRow.appendChild(amount);
    var track = el("div", "wqo-track");
    var bar = el("span");
    track.appendChild(bar);
    var hint = el("p", "wqo-hint");
    hint.setAttribute("aria-live", "polite");
    var add = el("salla-button", "wqo-add", t("أضف الكل إلى السلة", "Add all to cart"));
    add.setAttribute("width", "wide");
    add.addEventListener("click", addAll);
    foot.appendChild(sumRow);
    foot.appendChild(track);
    foot.appendChild(hint);
    foot.appendChild(add);

    sheet.appendChild(head);
    sheet.appendChild(searchBox);
    sheet.appendChild(list);
    sheet.appendChild(foot);
    root.appendChild(backdrop);
    root.appendChild(sheet);
    document.body.appendChild(root);
    document.documentElement.style.overflow = "hidden";
    document.addEventListener("keydown", onKey);

    ui = { root: root, sheet: sheet, rule: rule, search: search, list: list, foot: foot, sum: sum, amount: amount, track: track, bar: bar, hint: hint, add: add };
    x.focus();
    if (data) { ui.rule.textContent = ruleText(); foot.hidden = false; showList(""); } else load();
  }

  // ---------- styles: the theme's colors and font, our layout ----------

  function addStyles() {
    var css = el("style");
    css.textContent =
      ".wqo-root{--wqo-primary:var(--color-primary,#004d5b);--wqo-on-primary:var(--color-primary-reverse,#fff);--wqo-bg:#fff;--wqo-surface:#f6f7f8;--wqo-text:#1f2a2c;--wqo-muted:#6b7778;--wqo-border:#e4e7e8;--wqo-danger:#c62f2f;--wqo-ok:#16794c;" +
      "position:fixed;inset:0;z-index:10000;font-family:var(--font-main,inherit);color:var(--wqo-text)}" +
      ".wqo-root.wqo-dark{--wqo-bg:#16191b;--wqo-surface:#20252a;--wqo-text:#eef1f2;--wqo-muted:#9aa5a8;--wqo-border:#30373c;--wqo-danger:#ff7b72;--wqo-ok:#4cc38a}" +
      ".wqo-backdrop{position:absolute;inset:0;background:rgba(0,0,0,.45)}" +
      ".wqo-sheet{position:absolute;inset:0;display:flex;flex-direction:column;background:var(--wqo-bg);overflow:hidden}" +
      "@media (min-width:768px){.wqo-sheet{inset:5vh auto auto 50%;transform:translateX(-50%);width:min(920px,calc(100vw - 48px));height:90vh;border-radius:16px;box-shadow:0 20px 60px rgba(0,0,0,.25)}}" +
      ".wqo-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:16px 16px 8px}" +
      ".wqo-title{margin:0;font-size:1.15rem;font-weight:700}" +
      ".wqo-rule{margin:4px 0 0;font-size:.85rem;color:var(--wqo-muted)}" +
      ".wqo-close{width:40px;height:40px;flex:none;border:0;border-radius:50%;background:var(--wqo-surface);color:var(--wqo-text);font-size:18px;cursor:pointer;display:grid;place-items:center}" +
      ".wqo-search{display:flex;align-items:center;gap:8px;margin:4px 16px 8px;padding:0 12px;border:1px solid var(--wqo-border);border-radius:10px;background:var(--wqo-surface);color:var(--wqo-muted)}" +
      ".wqo-search input{flex:1;min-width:0;border:0;background:transparent;color:var(--wqo-text);padding:11px 0;font:inherit;outline:0}" +
      ".wqo-list{flex:1;overflow-y:auto;padding:4px 16px 16px;display:grid;gap:12px;align-content:start}" +
      ".wqo-product{border:1px solid var(--wqo-border);border-radius:12px;padding:12px;display:grid;gap:10px}" +
      ".wqo-product-head{display:flex;align-items:center;gap:10px;min-width:0}" +
      ".wqo-thumb{width:44px;height:44px;flex:none;border-radius:8px;object-fit:cover;background:var(--wqo-surface)}" +
      ".wqo-product-name{font-weight:700;color:inherit;text-decoration:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
      ".wqo-lines{display:grid;grid-template-columns:repeat(auto-fill,minmax(136px,1fr));gap:8px}" +
      ".wqo-line{border:1px solid var(--wqo-border);border-radius:10px;padding:8px;display:grid;gap:6px;background:var(--wqo-surface)}" +
      ".wqo-line-top{display:flex;justify-content:space-between;gap:6px;font-size:.85rem}.wqo-line-label{font-weight:700}.wqo-line-price{color:var(--wqo-muted);white-space:nowrap}" +
      ".wqo-stepper{display:grid;grid-template-columns:32px 1fr 32px;align-items:center;border:1px solid var(--wqo-border);border-radius:8px;background:var(--wqo-bg);overflow:hidden}" +
      ".wqo-step{height:34px;border:0;background:transparent;color:var(--wqo-primary);cursor:pointer;font-size:14px}.wqo-step:disabled{color:var(--wqo-muted);cursor:not-allowed}" +
      ".wqo-qty{width:100%;min-width:0;height:34px;border:0;background:transparent;color:var(--wqo-text);text-align:center;font:700 1rem/1 inherit;outline:0}" +
      ".wqo-line-note{min-height:1.2em;font-size:.75rem;color:var(--wqo-muted)}" +
      ".wqo-line.wqo-out{opacity:.55}" +
      ".wqo-line.wqo-has-error{border-color:var(--wqo-danger)}.wqo-has-error .wqo-line-note{color:var(--wqo-danger);font-weight:700}" +
      ".wqo-line.wqo-done{border-color:var(--wqo-ok)}.wqo-done .wqo-line-note{color:var(--wqo-ok);font-weight:700}" +
      ".wqo-empty{margin:24px 0;text-align:center;color:var(--wqo-muted)}" +
      ".wqo-foot{border-top:1px solid var(--wqo-border);padding:12px 16px calc(12px + env(safe-area-inset-bottom));display:grid;gap:8px;background:var(--wqo-bg)}" +
      ".wqo-foot[hidden]{display:none}" +
      ".wqo-sum{display:flex;justify-content:space-between;align-items:baseline;gap:8px}.wqo-sum span{font-weight:700;color:var(--wqo-primary);font-size:1.1rem}" +
      ".wqo-track{height:6px;border-radius:6px;background:var(--wqo-surface);overflow:hidden}.wqo-track span{display:block;height:100%;width:0;background:var(--wqo-primary);transition:width .2s}" +
      ".wqo-track.wqo-reached span{background:var(--wqo-ok)}" +
      ".wqo-hint{margin:0;font-size:.85rem;color:var(--wqo-muted)}" +
      ".wqo-done-panel{position:absolute;inset:0;background:var(--wqo-bg);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px;text-align:center}" +
      ".wqo-done-panel h3{margin:0;font-size:1.2rem}.wqo-done-panel p{margin:0;color:var(--wqo-muted)}.wqo-done-panel salla-button{width:min(320px,100%)}" +
      ".wqo-done-icon{width:64px;height:64px;border-radius:50%;display:grid;place-items:center;font-size:28px;color:var(--wqo-ok);background:color-mix(in srgb,var(--wqo-ok) 14%,transparent)}" +
      ".wqo-fab{position:fixed;bottom:16px;inset-inline-start:16px;z-index:9999;display:flex;align-items:center;gap:8px;padding:12px 18px;border:0;border-radius:999px;background:var(--color-primary,#004d5b);color:var(--color-primary-reverse,#fff);font:700 .95rem var(--font-main,inherit);box-shadow:0 6px 20px rgba(0,0,0,.2);cursor:pointer}";
    document.head.appendChild(css);
  }

  // ---------- start: show the button only to wholesale customers ----------

  var fab = null;

  function start() {
    addStyles();
    fab = el("button", "wqo-fab");
    fab.type = "button";
    fab.appendChild(icon("list"));
    fab.appendChild(el("span", "", t("طلب الجملة", "Wholesale order")));
    fab.addEventListener("click", open);
    document.body.appendChild(fab);
    if (/[?&]wholesale=1\b/.test(location.search)) open(); // a link the merchant can share: ?wholesale=1
  }

  var known = remembered();
  if (known === true) start();
  else if (known === null) {
    post("/access").then(function (res) {
      if (res.httpStatus !== 200) return; // ask again on the next page
      remember(Boolean(res.allowed));
      if (res.allowed) start();
    }).catch(function () { /* our server is down: show nothing rather than a broken button */ });
  }
})();
