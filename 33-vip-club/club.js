// The club: turning on Recurring Payments, members joining and cancelling, the daily run that charges
// due members, and the customer group plus coupon that give members their perks.
import db from "./db.js";
import { sallaApi } from "./salla.js";

export const SLUG = "vip-club";   // names this plan in every subscription event
const GRACE_DAYS = 3;             // a failed renewal keeps benefits this long, so a card can be fixed
const DAY = 86_400_000;

const day = (ms) => new Date(ms).toISOString().slice(0, 10);

// ---------- 1. Setup: Recurring Payments, a customer group, and a coupon only that group can use ----------

export async function enableRecurring(merchantId) {
  // Recurring Payments is off in every store until an app turns it on.
  await sallaApi(merchantId, "/settings/fields/enable_recurring_payment", { method: "PUT", body: { value: true } });
  db.prepare("UPDATE stores SET recurring_on = 1 WHERE merchant_id = ?").run(merchantId);
}

const GROUP_NAME = "نادي VIP";

function couponBody(c, expires) {
  return {
    code: c.code, type: "percentage", amount: c.discount, maximum_amount: c.max_discount, free_shipping: Boolean(c.free_shipping),
    exclude_sale_products: false, // Salla requires this field, though the reference doesn't mark it
    list_include_groups: [c.group_id], start_date: day(Date.now()), expiry_date: expires,
  };
}

export async function saveClub(merchantId, input) {
  const productId = Number(input.product_id);
  const discount = Math.round(Number(input.discount));
  const maxDiscount = Number(input.max_discount);
  const code = String(input.code || "").trim().toUpperCase();
  if (!(productId > 0) || !(discount >= 0 && discount <= 50) || !(maxDiscount >= 1 && maxDiscount <= 5000)) throw Object.assign(new Error("bad_values"), { status: 422 });
  if (!/^[A-Z0-9]{3,12}$/.test(code)) throw Object.assign(new Error("bad_code"), { status: 422 });
  if (!discount && !input.free_shipping) throw Object.assign(new Error("no_benefit"), { status: 422 });

  const { data: p } = await sallaApi(merchantId, `/products/${productId}`); // its price is the monthly fee
  const club = db.prepare("SELECT * FROM clubs WHERE merchant_id = ?").get(merchantId);

  // One group per store, made once. Customers in it are the members. A launch that failed halfway
  // may already have made it, and Salla refuses a second group with the same name, so look first.
  const groupId = club?.group_id
    ?? (await sallaApi(merchantId, "/customers/groups")).data?.find((g) => g.name === GROUP_NAME)?.id
    ?? (await sallaApi(merchantId, "/customers/groups", { method: "POST", body: { name: GROUP_NAME } })).data.id;

  // The coupon carries the benefits. Only customers in the group can use it, so the code can be public.
  const expires = day(Date.now() + 365 * DAY);
  const coupon = couponBody({ code, discount, max_discount: maxDiscount, free_shipping: input.free_shipping, group_id: groupId }, expires);
  const couponId = club?.coupon_id
    ? (await sallaApi(merchantId, `/coupons/${club.coupon_id}`, { method: "PUT", body: coupon }), club.coupon_id)
    : (await sallaApi(merchantId, "/coupons", { method: "POST", body: coupon })).data.id;

  db.prepare(`INSERT INTO clubs (merchant_id, product_id, product_name, product_url, price, discount, max_discount, free_shipping, code, group_id, coupon_id, coupon_expires)
    VALUES (@m, @pid, @pname, @purl, @price, @discount, @max, @ship, @code, @group, @coupon, @expires)
    ON CONFLICT (merchant_id) DO UPDATE SET product_id = excluded.product_id, product_name = excluded.product_name, product_url = excluded.product_url,
      price = excluded.price, discount = excluded.discount, max_discount = excluded.max_discount, free_shipping = excluded.free_shipping,
      code = excluded.code, group_id = excluded.group_id, coupon_id = excluded.coupon_id, coupon_expires = excluded.coupon_expires`)
    .run({ m: merchantId, pid: productId, pname: String(p.name || ""), purl: String(p.urls?.customer || p.url || ""), price: Number(p.price?.amount) || 0,
      discount, max: maxDiscount, ship: input.free_shipping ? 1 : 0, code, group: groupId, coupon: couponId, expires });
}

// ---------- 2. Members join and leave the group ----------

async function joinGroup(merchantId, member) {
  const club = db.prepare("SELECT group_id FROM clubs WHERE merchant_id = ?").get(merchantId);
  if (!club?.group_id) return;
  await sallaApi(merchantId, "/customers/groups/add_customers", { method: "POST", body: { group_id: club.group_id, customers: [member.customer_id] } });
  db.prepare("UPDATE members SET in_group = 1 WHERE subscription_id = ?").run(member.subscription_id);
}

async function leaveGroup(merchantId, member) {
  const club = db.prepare("SELECT group_id FROM clubs WHERE merchant_id = ?").get(merchantId);
  // Keep the customer's other groups: send back their list without ours.
  const { data: c } = await sallaApi(merchantId, `/customers/${member.customer_id}`);
  const groups = (c.groups || []).map((g) => Number(g.id ?? g)).filter((id) => id !== club?.group_id);
  await sallaApi(merchantId, `/customers/${member.customer_id}`, { method: "PUT", body: { groups } });
  db.prepare("UPDATE members SET in_group = 0, status = 'ended' WHERE subscription_id = ?").run(member.subscription_id);
}

// subscription.created: the first month is paid at checkout.
export async function memberJoined(merchantId, s) {
  if (s.slug !== SLUG || !s.reference?.customer) return; // another app's plan, or another plan of yours
  db.prepare(`INSERT INTO members (subscription_id, merchant_id, customer_id, amount, joined_at, valid_till)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (subscription_id) DO NOTHING`)
    .run(s.id, merchantId, Number(s.reference.customer), s.total?.amount ?? null, s.created_at ?? new Date().toISOString(), s.valid_till ?? null);
  const member = db.prepare("SELECT * FROM members WHERE subscription_id = ?").get(s.id);
  const { data: c } = await sallaApi(merchantId, `/customers/${member.customer_id}`); // a name the merchant recognises
  db.prepare("UPDATE members SET name = ?, mobile = ? WHERE subscription_id = ?")
    .run(`${c.first_name ?? ""} ${c.last_name ?? ""}`.trim(), c.mobile ? `${c.mobile_code ?? ""}${c.mobile}` : "", s.id);
  await joinGroup(merchantId, member);
}

function addMonth(iso) {
  const d = new Date(iso);
  d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString();
}

export function chargeSucceeded(merchantId, data) {
  const m = db.prepare("SELECT * FROM members WHERE subscription_id = ? AND merchant_id = ?").get(data.id, merchantId);
  if (!m) return;
  const open = db.prepare("SELECT valid_till FROM charges WHERE subscription_id = ? AND status IN ('sent', 'unknown')").get(m.subscription_id);
  const sallaDate = data.valid_till && Date.parse(data.valid_till) > Date.parse(m.valid_till) ? data.valid_till : null;
  if (!open && !sallaDate) return; // a repeat of a webhook you already handled
  if (open) db.prepare("UPDATE charges SET status = 'succeeded', error = NULL WHERE subscription_id = ? AND valid_till = ?").run(m.subscription_id, open.valid_till);
  // Prefer Salla's new date. Without one, the paid month moves forward by one month.
  db.prepare("UPDATE members SET valid_till = ?, status = 'active' WHERE subscription_id = ?").run(sallaDate ?? addMonth(m.valid_till), m.subscription_id);
}

export function chargeFailed(merchantId, data) {
  const m = db.prepare("SELECT * FROM members WHERE subscription_id = ? AND merchant_id = ?").get(data.id, merchantId);
  if (!m || m.status !== "active") return;
  db.prepare("UPDATE charges SET status = 'failed', error = ? WHERE subscription_id = ? AND status IN ('sent', 'unknown')")
    .run(String(data.message ?? "payment failed").slice(0, 200), m.subscription_id);
  db.prepare("UPDATE members SET status = 'failed' WHERE subscription_id = ?").run(m.subscription_id);
}

// Cancelled is not ended: the member paid for this month, so the benefits stay until valid_till.
export function memberCancelled(merchantId, data) {
  db.prepare("UPDATE members SET status = 'cancelled' WHERE subscription_id = ? AND merchant_id = ? AND status IN ('active', 'failed')").run(data.id, merchantId);
}

export async function cancelMembership(merchantId, subscriptionId) {
  const m = db.prepare("SELECT * FROM members WHERE subscription_id = ? AND merchant_id = ?").get(subscriptionId, merchantId);
  if (!m || !["active", "failed"].includes(m.status)) return false;
  // No more charges; it can't be restarted. 404: Salla already ended it (a missed event), so carry on.
  await sallaApi(merchantId, `/subscriptions/${m.subscription_id}`, { method: "DELETE" }).catch((err) => { if (err.status !== 404) throw err; });
  memberCancelled(merchantId, { id: m.subscription_id });
  return true;
}

// ---------- 3. The daily job: renew who is due, remove who is done ----------

export async function daily(now = Date.now()) {
  // Renew: one try per member per month. The claim row makes a restart or a second run harmless.
  for (const m of db.prepare("SELECT * FROM members WHERE status = 'active' AND valid_till IS NOT NULL").all()) {
    if (Date.parse(m.valid_till) > now) continue;
    const claim = db.prepare("INSERT OR IGNORE INTO charges (subscription_id, valid_till, merchant_id) VALUES (?, ?, ?)").run(m.subscription_id, m.valid_till, m.merchant_id);
    if (!claim.changes) continue;
    try {
      await sallaApi(m.merchant_id, `/subscriptions/${m.subscription_id}/charge`, { method: "POST" }); // the result arrives as a webhook
    } catch (err) {
      // Salla said no: the charge was refused. No answer: it may still go through, so never try again blind.
      db.prepare("UPDATE charges SET status = ?, error = ? WHERE subscription_id = ? AND valid_till = ?")
        .run(err.status ? "failed" : "unknown", err.message, m.subscription_id, m.valid_till);
      if (err.status) db.prepare("UPDATE members SET status = 'failed' WHERE subscription_id = ?").run(m.subscription_id);
    }
  }

  // Remove: cancelled after the paid month, failed after the grace days, or a charge nobody heard back about.
  for (const m of db.prepare("SELECT * FROM members WHERE in_group = 1").all()) {
    const paidUntil = Date.parse(m.valid_till);
    const done = (m.status === "cancelled" && now > paidUntil)
      || (m.status !== "cancelled" && now > paidUntil + GRACE_DAYS * DAY);
    if (!done) continue;
    try {
      // A renewal that never went through: stop the subscription too, so the customer can join again later.
      if (m.status !== "cancelled") await sallaApi(m.merchant_id, `/subscriptions/${m.subscription_id}`, { method: "DELETE" }).catch((err) => { if (err.status !== 404) throw err; });
      await leaveGroup(m.merchant_id, m);
    } catch (err) { console.error("leave group", m.subscription_id, err.message); }
  }

  // Keep the coupon alive: move its expiry a year ahead when a month is left.
  for (const c of db.prepare("SELECT * FROM clubs WHERE coupon_id IS NOT NULL").all()) {
    if (Date.parse(c.coupon_expires) - now > 30 * DAY) continue;
    const expires = day(now + 365 * DAY);
    try {
      await sallaApi(c.merchant_id, `/coupons/${c.coupon_id}`, { method: "PUT", body: couponBody(c, expires) });
      db.prepare("UPDATE clubs SET coupon_expires = ? WHERE merchant_id = ?").run(expires, c.merchant_id);
    } catch (err) { console.error("coupon expiry", c.merchant_id, err.message); }
  }
}

// What the store may show: the offer, never who is a member.
export function publicClub(merchantId) {
  const c = db.prepare("SELECT * FROM clubs WHERE merchant_id = ?").get(merchantId);
  if (!c?.coupon_id) return { active: false };
  return { active: true, product_id: c.product_id, product_url: c.product_url, price: c.price, discount: c.discount,
    max_discount: c.max_discount, free_shipping: Boolean(c.free_shipping), code: c.code };
}
