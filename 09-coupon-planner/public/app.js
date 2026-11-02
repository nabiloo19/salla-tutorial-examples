// Coupon Planner, the dashboard side. One page with three views (Overview, Coupons, Calendar)
// shown as tabs in the dashboard's navigation. The view is kept in the URL hash, so a reload
// stays on the same tab.
import { embedded } from "https://esm.sh/@salla.sa/embedded-sdk@0.2.6";
import { SEASONS, seasonByKey, nextDates, today, addDays, daysBetween } from "/seasons.js";

const view = document.getElementById("view");
let locale = "ar";
let session = null;
const t = (ar, en) => (locale === "ar" ? ar : en);

async function start() {
  // Connect to the dashboard first. layout gives the merchant's language, text direction and theme.
  const { layout } = await embedded.init();
  locale = layout.locale === "en" ? "en" : "ar";
  const root = document.documentElement;
  root.lang = locale;
  root.dir = layout.dir || (locale === "ar" ? "rtl" : "ltr");
  root.dataset.theme = layout.theme || "light";
  // Follow the dashboard live when the merchant switches between light and dark.
  embedded.onThemeChange((theme) => { root.dataset.theme = theme; });

  // Trade the short-lived dashboard token for a session from your server.
  const token = embedded.auth.getToken();
  if (!token) return embedded.destroy(); // opened outside the Salla dashboard
  const res = await fetch("/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  });
  if (res.status === 409) {
    view.replaceChildren(emptyCard(t("جارٍ ربط متجرك", "Connecting your store"),
      t("لم تصل بيانات الربط من سلة بعد. أعد تحميل الصفحة بعد لحظات.", "Salla hasn't sent your store's access yet. Reload in a moment.")));
    return embedded.ready();
  }
  if (!res.ok) return embedded.destroy();
  ({ session } = await res.json());

  await addTabs();
  embedded.nav.onNavItemClick(({ value }) => go(value));
  embedded.nav.onActionClick(onAction);
  window.addEventListener("hashchange", show);
  await show();
  // Tell the dashboard the page is ready, so it removes its own loading screen.
  embedded.ready(); // reveal the page only when the first view is drawn
}

// Every call to your server carries the session. A 401 means it expired:
// refresh() asks the dashboard to reload the page with a fresh token.
async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session}` },
  });
  if (res.status === 401) {
    embedded.auth.refresh();
    throw new Error(t("انتهت الجلسة، جارٍ التحديث", "Session expired, refreshing"));
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(errorText(body.error));
  return body;
}

const ERRORS = {
  season: ["اختر المناسبة", "Pick an occasion"],
  code: ["اكتب كوداً من 3 إلى 20 حرفاً أو رقماً بالإنجليزية", "Use 3 to 20 English letters or digits for the code"],
  type: ["اختر نوع الخصم", "Pick a discount type"],
  amount: ["اكتب قيمة خصم صحيحة، والنسبة لا تزيد عن 100", "Enter a valid discount, a percentage can't be over 100"],
  max: ["اكتب الحد الأعلى للخصم", "Enter the maximum discount"],
  dates: ["اختر تاريخ البداية وتاريخ النهاية", "Pick a start date and an end date"],
  end_in_past: ["تاريخ النهاية يجب أن يكون بعد اليوم", "The end date must be after today"],
  not_found: ["الكوبون غير موجود", "Coupon not found"],
  salla_api: ["تعذر الاتصال بسلة، حاول مرة أخرى", "Couldn't reach Salla, try again"],
};
const errorText = (code) => (ERRORS[code] ? t(...ERRORS[code]) : code || t("حدث خطأ", "Something went wrong"));

const TABS = [
  { value: "overview", ar: "نظرة عامة", en: "Overview" },
  { value: "coupons", ar: "الكوبونات", en: "Coupons" },
  { value: "calendar", ar: "التقويم", en: "Calendar" },
];

async function addTabs() {
  const { tab } = route();
  for (const item of TABS) {
    await embedded.nav.addNavItem({
      title: t(item.ar, item.en),
      value: item.value,
      url: `/apps/coupon-planner/${item.value}`,
      active: item.value === tab,
    });
  }
}

// The hash is the route: #overview, #coupons, #calendar, #new or #new/national-day.
// Changing it never reloads the page, so the dashboard token in the address stays.
function route() {
  const [name, arg] = location.hash.slice(1).split("/");
  if (name === "new") return { view: "new", tab: "coupons", arg };
  const tab = TABS.some((item) => item.value === name) ? name : "overview";
  return { view: tab, tab };
}

function go(hash) {
  if (location.hash.slice(1) === hash) show(); // same route: just draw it again
  else location.hash = hash; // the hashchange listener calls show()
}

const VIEWS = { overview: renderOverview, coupons: renderCoupons, calendar: renderCalendar, new: renderNewCoupon };
let renders = 0;

async function show() {
  const { view: name, tab, arg } = route();
  const run = ++renders;
  embedded.nav.updateNavItem({ value: tab, active: true }); // also clears the other tabs
  const item = TABS.find((x) => x.value === tab);
  // The title and the main button live in the dashboard's own top bar, not inside the page.
  embedded.page.setTitle(name === "new" ? t("كوبون جديد", "New coupon") : t(item.ar, item.en));
  setAction(name);

  embedded.ui.loading.show();
  try {
    const nodes = await VIEWS[name](arg);
    if (run === renders) view.replaceChildren(...nodes); // skip if the merchant already moved on
  } catch (err) {
    embedded.ui.toast.error(err.message);
  } finally {
    embedded.ui.loading.hide();
  }
}

// One button in the dashboard's top bar, changed per view.
function setAction(name) {
  if (name === "new") {
    embedded.nav.setAction({
      title: t("إنشاء الكوبون", "Create coupon"),
      value: "create",
      icon: "hgi hgi-stroke hgi-tick-02",
    });
  } else {
    embedded.nav.setAction({ title: t("كوبون جديد", "New coupon"), value: "new", icon: "hgi hgi-stroke hgi-add-01" });
  }
}

function onAction(value) {
  if (value === "new") go("new");
  if (value === "create") createCoupon();
}

// Small helpers. Anything from data goes in as text, never as HTML.
function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

const intl = () => `${locale}-u-ca-gregory-nu-latn`;
const fmtDay = (iso, opts) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(intl(), { timeZone: "UTC", ...opts });
const money = (n, currency) =>
  new Intl.NumberFormat(intl(), { style: "currency", currency, minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(n);
const seasonName = (key) => { const s = seasonByKey(key); return s ? t(s.ar, s.en) : key; };

function statusOf(c, now) {
  if (c.paused) return "paused";
  if (now < c.start) return "upcoming";
  if (now > c.end) return "ended";
  return "active";
}
const STATUS = { active: ["نشط", "Active"], upcoming: ["قادم", "Upcoming"], ended: ["انتهى", "Ended"], paused: ["موقوف", "Paused"] };

function discount(c) {
  if (c.type !== "percentage") return t(`خصم ${money(c.amount, c.currency)}`, `${money(c.amount, c.currency)} off`);
  const cap = c.max ? t(` حتى ${money(c.max, c.currency)}`, ` up to ${money(c.max, c.currency)}`) : "";
  return t(`خصم ${c.amount}%`, `${c.amount}% off`) + cap;
}

function dateTile(iso, hijri) {
  const tile = el("div", "date");
  if (iso) tile.append(el("b", "", fmtDay(iso, { day: "numeric" })), el("span", "", fmtDay(iso, { month: "short" })));
  else tile.append(el("b", "", "?"), el("span", "", hijri ? t("هجري", "Hijri") : t("متغير", "Varies")));
  return tile;
}

function card(title, hint) {
  const box = el("section", "card");
  const header = el("div", "card-header");
  header.append(el("h2", "card-title", title));
  if (hint) header.append(el("p", "card-hint", hint));
  box.append(header);
  return box;
}

function emptyCard(title, text) {
  const box = el("section", "card empty");
  box.append(el("strong", "", title), el("span", "", text));
  return box;
}

function stat(value, label, tone) {
  const box = el("div", tone ? `stat ${tone}` : "stat");
  box.append(el("b", "", String(value)), el("span", "", label));
  return box;
}

function couponRow(c, now, withDelete) {
  const row = el("div", "row");
  const info = el("div", "info");
  const name = el("div", "name", `${seasonName(c.season)} `);
  name.append(el("span", "code", c.code));
  const range = t(`من ${fmtDay(c.start, { day: "numeric", month: "long" })} إلى ${fmtDay(c.end, { day: "numeric", month: "long" })}`,
    `${fmtDay(c.start, { day: "numeric", month: "long" })} to ${fmtDay(c.end, { day: "numeric", month: "long" })}`);
  info.append(name, el("div", "meta", `${discount(c)} · ${range}`));
  const uses = el("div", "uses");
  uses.append(el("b", "", String(c.uses)), el("span", "", t("استخدام", "uses")));
  const status = statusOf(c, now);
  row.append(dateTile(c.start), info, uses, el("span", `badge ${status}`, t(...STATUS[status])));
  if (withDelete) {
    const del = el("button", "btn danger", t("حذف", "Delete"));
    del.type = "button";
    del.addEventListener("click", () => deleteCoupon(c));
    row.append(del);
  }
  return row;
}

async function renderOverview() {
  const { today: now, coupons } = await api("/api/coupons");
  const count = (status) => coupons.filter((c) => statusOf(c, now) === status).length;
  const stats = el("div", "stats");
  stats.append(
    stat(count("active"), t("كوبون نشط الآن", "coupons running now"), "success"),
    stat(count("upcoming"), t("كوبون قادم", "coupons coming up"), "warning"),
    stat(coupons.reduce((sum, c) => sum + c.uses, 0), t("مرة استُخدمت كوبوناتك", "times your coupons were used")),
  );

  // Every occasion, soonest first. Hijri ones have no fixed date, so they come last.
  const occasions = card(t("المناسبات القادمة", "Coming occasions"),
    t("رمضان والعيدان يتبعون التقويم الهجري، اختر تواريخها عند إنشاء الكوبون.",
      "Ramadan and the two Eids follow the Hijri calendar, pick their dates when you create the coupon."));
  const list = SEASONS.map((s) => ({ s, dates: nextDates(s, now) }))
    .sort((a, b) => (a.dates?.start || "9999").localeCompare(b.dates?.start || "9999"));
  for (const { s, dates } of list) {
    const row = el("div", "row");
    const info = el("div", "info");
    const days = dates ? daysBetween(now, dates.start) : null;
    info.append(el("div", "name", t(s.ar, s.en)), el("div", "meta",
      days === null ? t("اختر التواريخ بنفسك", "You pick the dates")
        : days <= 0 ? t("جارية الآن", "Happening now")
        : t(`بعد ${days} يوم`, `In ${days} days`)));
    row.append(dateTile(dates?.start, s.hijri), info);
    const planned = coupons.find((c) => c.season === s.key && c.end >= now);
    if (planned) {
      const badge = el("span", "badge active", `${t("مخطط", "Planned")} · `);
      badge.append(el("span", "code", planned.code));
      row.append(badge);
    } else {
      const plan = el("button", "btn", t("خطط كوبون", "Plan a coupon"));
      plan.type = "button";
      plan.addEventListener("click", () => go(`new/${s.key}`));
      row.append(plan);
    }
    occasions.append(row);
  }
  return [stats, occasions];
}

async function renderCoupons() {
  const { today: now, coupons } = await api("/api/coupons");
  if (!coupons.length) {
    return [emptyCard(t("لا توجد كوبونات بعد", "No coupons yet"),
      t("اضغط \"كوبون جديد\" في الأعلى لتخطط أول كوبون لموسم قادم.", "Click \"New coupon\" at the top to plan your first season coupon."))];
  }
  const list = card(t("كوبونات المواسم", "Season coupons"),
    t("كل كوبون هنا موجود في صفحة الكوبونات في متجرك.", "Every coupon here is also on your store's Coupons page."));
  for (const c of [...coupons].sort((a, b) => a.start.localeCompare(b.start))) list.append(couponRow(c, now, true));
  return [list];
}

async function deleteCoupon(c) {
  const { confirmed } = await embedded.ui.confirm({
    title: t("حذف الكوبون؟", "Delete this coupon?"),
    message: t(`سيُحذف الكوبون ${c.code} من متجرك ولن يستطيع العملاء استخدامه.`,
      `${c.code} will be deleted from your store and customers won't be able to use it.`),
    confirmText: t("حذف", "Delete"),
    cancelText: t("إلغاء", "Cancel"),
    variant: "danger",
  });
  if (!confirmed) return;

  embedded.ui.loading.show();
  try {
    await api(`/api/coupons/${c.id}`, { method: "DELETE" });
    embedded.ui.toast.success(t(`تم حذف الكوبون ${c.code}`, `${c.code} deleted`));
    await show();
  } catch (err) {
    embedded.ui.toast.error(err.message);
  } finally {
    embedded.ui.loading.hide();
  }
}

function choice(name, value, label, checked) {
  const wrap = el("label", "choice");
  const input = el("input");
  Object.assign(input, { type: "radio", name, value, checked });
  wrap.append(input, el("span", "", label));
  return wrap;
}

function field(label, input, hint) {
  const wrap = el("label", "field", label);
  if (hint) wrap.append(el("small", "", hint));
  wrap.append(input);
  return wrap;
}

function input(type, name, value, extra = {}) {
  const node = el("input");
  Object.assign(node, { type, name, value: value ?? "", ...extra });
  return node;
}

function renderNewCoupon(preset) {
  const now = today();
  const soonest = SEASONS.filter((s) => nextDates(s, now))
    .sort((a, b) => nextDates(a, now).start.localeCompare(nextDates(b, now).start))[0];
  const selected = seasonByKey(preset) || soonest;

  const form = el("form", "card");
  form.id = "coupon-form";
  form.noValidate = true;
  const header = el("div", "card-header");
  header.append(el("h2", "card-title", t("خطط كوبون موسم", "Plan a season coupon")),
    el("p", "card-hint", t("يُنشأ الكوبون في صفحة الكوبونات في متجرك ويعمل بين التاريخين فقط.",
      "The coupon is created on your store's Coupons page and only works between the two dates.")));
  const body = el("div", "card-body");

  const seasons = el("div");
  const seasonChoices = el("div", "choices");
  for (const s of SEASONS) seasonChoices.append(choice("season", s.key, t(s.ar, s.en), s === selected));
  seasons.append(el("div", "group-label", t("المناسبة", "Occasion")), seasonChoices);
  const note = el("p", "note");

  const startInput = input("date", "start", "");
  const endInput = input("date", "end", "", { min: addDays(now, 1) });
  const dates = el("div", "grid-2");
  dates.append(field(t("يبدأ في", "Starts on"), startInput), field(t("ينتهي في", "Ends on"), endInput));

  const types = el("div");
  const typeChoices = el("div", "choices");
  typeChoices.append(choice("type", "percentage", t("نسبة مئوية", "Percentage"), true),
    choice("type", "fixed", t("مبلغ ثابت", "Fixed amount"), false));
  types.append(el("div", "group-label", t("نوع الخصم", "Discount type")), typeChoices);

  const amounts = el("div", "grid-2");
  const maxField = field(t("الحد الأعلى للخصم", "Maximum discount"), input("number", "max", 100, { min: 1, inputMode: "decimal" }),
    t("بالريال، أعلى مبلغ يخصمه الكوبون من الطلب", "In SAR, the most the coupon takes off an order"));
  amounts.append(field(t("قيمة الخصم", "Discount"), input("number", "amount", 15, { min: 1, inputMode: "decimal" }),
    t("النسبة أو المبلغ بالريال", "Percent or amount in SAR")), maxField);

  const codeInput = input("text", "code", "", { maxLength: 20, autocomplete: "off", spellcheck: false });
  const code = field(t("كود الكوبون", "Coupon code"), codeInput,
    t("حروف إنجليزية وأرقام فقط، يكتبه العميل عند الدفع", "English letters and digits only, customers type it at checkout"));

  body.append(seasons, note, dates, types, amounts, code);
  form.append(header, body);

  // Picking an occasion fills in its dates and a code. Hijri occasions leave the dates to the merchant.
  // The code ends with the start year (NATIONAL27), unless the merchant typed their own.
  const suggestedCode = () =>
    `${seasonByKey(form.elements.season.value).code}${(startInput.value || now).slice(2, 4)}`;
  let suggested = "";
  function applySeason() {
    const s = seasonByKey(form.elements.season.value);
    const next = nextDates(s, now);
    startInput.value = next?.start || "";
    endInput.value = next?.end || "";
    codeInput.value = suggested = suggestedCode();
    note.hidden = Boolean(next);
    note.textContent = s.hijri
      ? t("موعد هذه المناسبة يتغير كل عام حسب التقويم الهجري، اختر تاريخ البداية والنهاية.",
        "This occasion moves every year with the Hijri calendar, so pick the start and end dates.")
      : t("موعد العودة للمدارس يختلف كل عام، اختر تاريخ البداية والنهاية.",
        "The school calendar changes every year, so pick the start and end dates.");
  }
  const applyType = () => { maxField.hidden = form.elements.type.value !== "percentage"; };
  startInput.addEventListener("change", () => {
    if (codeInput.value === suggested) codeInput.value = suggested = suggestedCode();
  });
  seasonChoices.addEventListener("change", applySeason);
  typeChoices.addEventListener("change", applyType);
  form.addEventListener("submit", (e) => { e.preventDefault(); createCoupon(); }); // Enter key
  applySeason();
  applyType();
  return [form];
}

let saving = false;

async function createCoupon() {
  const form = document.getElementById("coupon-form");
  if (!form || saving) return;
  const data = new FormData(form);
  const body = {
    season: data.get("season"),
    code: String(data.get("code")).trim().toUpperCase(),
    type: data.get("type"),
    amount: Number(data.get("amount")),
    max: Number(data.get("max")) || null,
    start: data.get("start"),
    end: data.get("end"),
  };

  saving = true;
  embedded.ui.loading.show();
  try {
    const created = await api("/api/coupons", { method: "POST", body: JSON.stringify(body) });
    embedded.ui.toast.success(t(`تم إنشاء الكوبون ${created.code}`, `Coupon ${created.code} created`));
    go("coupons");
  } catch (err) {
    embedded.ui.toast.error(err.message);
  } finally {
    saving = false;
    embedded.ui.loading.hide();
  }
}

const ACTIVITY = {
  created: ["أنشأت كوبون", "You created"],
  deleted: ["حذفت كوبون", "You deleted"],
  removed: ["حُذف من صفحة الكوبونات في سلة", "Removed on Salla's Coupons page"],
};

async function renderCalendar() {
  const [{ today: now, coupons }, { items }] = await Promise.all([api("/api/coupons"), api("/api/activity")]);

  const week = card(t("هذا الأسبوع", "This week"), t("ما يبدأ وما ينتهي في الأيام السبعة القادمة", "What starts and ends in the next seven days"));
  for (let i = 0; i < 7; i++) {
    const day = addDays(now, i);
    const events = [
      ...coupons.filter((c) => c.start === day).map((c) => ({ c, kind: "starts" })),
      ...coupons.filter((c) => c.end === day).map((c) => ({ c, kind: "ends" })),
    ];
    if (!events.length) continue;
    const block = el("div", "day");
    block.append(el("h3", "", i === 0 ? t("اليوم", "Today") : i === 1 ? t("غداً", "Tomorrow")
      : fmtDay(day, { weekday: "long", day: "numeric", month: "long" })));
    for (const { c, kind } of events) {
      const line = el("div", "event");
      line.append(el("span", `dot ${kind}`), el("span", "", kind === "starts" ? t("يبدأ", "Starts") : t("ينتهي", "Ends")),
        el("strong", "", seasonName(c.season)), el("span", "code", c.code));
      block.append(line);
    }
    week.append(block);
  }
  if (week.children.length === 1) {
    week.append(el("div", "day meta", t("لا شيء يبدأ أو ينتهي هذا الأسبوع.", "Nothing starts or ends this week.")));
  }

  const log = card(t("سجل التغييرات", "Activity log"), t("آخر 30 تغييراً على كوبونات المواسم", "The last 30 changes to your season coupons"));
  for (const item of items) {
    const row = el("div", "row");
    const info = el("div", "info");
    const name = el("div", "name", `${t(...ACTIVITY[item.action])} `);
    name.append(el("span", "code", item.code));
    const when = new Date(`${item.at.replace(" ", "T")}Z`)
      .toLocaleString(intl(), { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Riyadh" });
    info.append(name, el("div", "meta", `${seasonName(item.season)} · ${when}`));
    row.append(info);
    log.append(row);
  }
  if (!items.length) log.append(el("div", "day meta", t("لا يوجد نشاط بعد.", "No activity yet.")));
  return [week, log];
}

start();
