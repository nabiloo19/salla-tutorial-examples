// What the merchant paid for and what it allows. Salla sends app.subscription.* and app.trial.*
// events; we keep the current plan and add-ons and answer "may this store use X?" everywhere.
import db from "./db.js";
import { sallaApi } from "./salla.js";

// 1. What each thing a merchant can pay for unlocks. This is the only place prices meet features.
const PLAN_FEATURES = ["rentals"];                // the plan (monthly or yearly) and the trial
const ADDON_FEATURES = {                          // add-ons, by item_slug
  "more-items": ["unlimited_items"],
  "deposits": ["deposits"],
};
export const PLAN_ITEM_LIMIT = 5;                 // rental products on the plan without "more-items"

// 2. Billing events: store what happened. Nothing here decides access directly.
export const STATUS_FOR = {
  "app.trial.started": "trial",
  "app.subscription.started": "active",
  "app.subscription.renewed": "active",
  "app.subscription.canceled": "canceled",
  "app.trial.expired": "inactive",
  "app.trial.canceled": "inactive",
  "app.subscription.expired": "inactive",
};

const findItem = db.prepare(
  "SELECT * FROM subscriptions WHERE merchant_id = ? AND item_type = ? AND item_slug = ?");
const saveItem = db.prepare(`
  INSERT INTO subscriptions (merchant_id, item_type, item_slug, status, subscription_id, plan_type, end_date, features, store_type, event_at)
  VALUES (@merchant_id, @item_type, @item_slug, @status, @subscription_id, @plan_type, @end_date, @features, @store_type, @event_at)
  ON CONFLICT (merchant_id, item_type, item_slug) DO UPDATE SET
    status = excluded.status,
    subscription_id = COALESCE(excluded.subscription_id, subscription_id),
    plan_type = COALESCE(excluded.plan_type, plan_type),
    end_date = COALESCE(excluded.end_date, end_date),
    features = excluded.features,
    store_type = COALESCE(excluded.store_type, store_type),
    event_at = excluded.event_at`);

export function applyBillingEvent(evt) {
  const d = evt.data;
  const itemType = d.item_type || "plan"; // trial and plan payloads can leave item_type out: then it is the plan
  const itemSlug = d.item_slug || "";
  const stored = findItem.get(evt.merchant, itemType, itemSlug);

  // Events can arrive out of order. If this row already holds newer news, ignore the older event.
  if (stored && evt.created_at < stored.event_at) return;

  const status = STATUS_FOR[evt.event];
  const gainsAccess = status === "trial" || status === "active";
  saveItem.run({
    merchant_id: evt.merchant,
    item_type: itemType,
    item_slug: itemSlug,
    status,
    subscription_id: d.subscription_id ?? null, // changes on renewals, so it is data, never the key
    plan_type: d.plan_type ?? null,
    end_date: d.end_date ?? d.renew_date ?? null, // canceled keeps the stored date when the event has none
    features: JSON.stringify(gainsAccess ? d.features ?? [] : JSON.parse(stored?.features ?? "[]")),
    store_type: d.store_type ?? null,
    event_at: evt.created_at,
  });
}

// 3. The access check. Every paid feature asks this, and it only reads stored state.
// Salla sends times in Riyadh time with no zone ("2026-10-25 14:04:01"), or a bare date.
// Read them as +03:00, or a server running in UTC would be 3 hours off.
function endOf(date) {
  if (!date) return null;
  const s = String(date);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date(`${s}T23:59:59+03:00`); // a bare date means "through that day"
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(s)) return new Date(`${s.replace(" ", "T")}+03:00`);
  return new Date(s);
}

export function isUsable(item, now = new Date()) {
  if (item.status === "active") return true;
  if (item.status === "trial") return !item.end_date || now <= endOf(item.end_date);
  if (item.status === "canceled") return item.end_date != null && now <= endOf(item.end_date); // paid through end_date
  return false;
}

export function entitlements(merchantId) {
  const items = db.prepare("SELECT * FROM subscriptions WHERE merchant_id = ?").all(merchantId);
  const features = new Set();
  for (const item of items) {
    if (!isUsable(item)) continue;
    const unlocks = item.item_type === "plan" ? PLAN_FEATURES : ADDON_FEATURES[item.item_slug] ?? [];
    unlocks.forEach((f) => features.add(f));
    for (const extra of JSON.parse(item.features)) if (extra.quantity > 0) features.add(extra.key); // extra features bought with the plan
  }
  return { items, features };
}

export const canUse = (merchantId, feature) => entitlements(merchantId).features.has(feature);

export const itemLimit = (merchantId) => (canUse(merchantId, "unlimited_items") ? Infinity : PLAN_ITEM_LIMIT);

// 4. Reconcile with Salla: catch drift in both directions and repair it.
export async function reconcile(merchantId) {
  const { data } = await sallaApi(merchantId, `/apps/${process.env.SALLA_APP_ID}/subscriptions`);
  // one entry per plan or add-on Salla has on record for this store

  const logDrift = db.prepare("INSERT INTO drift (merchant_id, direction, item) VALUES (?, ?, ?)");
  db.transaction(() => {
    const listed = new Set();
    for (const s of data) {
      if (s.end_date && endOf(s.end_date) < new Date()) continue; // its period is over: not something to grant
      const itemType = s.item_type, itemSlug = s.item_slug || "";
      listed.add(`${itemType}:${itemSlug}`);
      const stored = findItem.get(merchantId, itemType, itemSlug);
      if (stored && isUsable(stored)) continue;
      // Salla has it, we were not granting it: a webhook never reached us.
      logDrift.run(merchantId, "closed", itemSlug || itemType);
      saveItem.run({
        merchant_id: merchantId, item_type: itemType, item_slug: itemSlug, status: "active",
        subscription_id: Number(s.id) || null, plan_type: s.plan_type ?? null, end_date: s.end_date ?? null,
        features: JSON.stringify(s.features ?? []), store_type: null, event_at: stored?.event_at ?? "",
      });
    }
    for (const stored of entitlements(merchantId).items) {
      if (stored.status !== "active" || listed.has(`${stored.item_type}:${stored.item_slug}`)) continue;
      // We grant it, Salla has nothing: an expired event never reached us.
      logDrift.run(merchantId, "open", stored.item_slug || stored.item_type);
      db.prepare("UPDATE subscriptions SET status = 'inactive' WHERE merchant_id = ? AND item_type = ? AND item_slug = ?")
        .run(merchantId, stored.item_type, stored.item_slug);
    }
    db.prepare("UPDATE stores SET synced_at = datetime('now') WHERE merchant_id = ?").run(merchantId);
  })();
}
