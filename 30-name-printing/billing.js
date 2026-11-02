// What the store paid for: its plan and the fonts-and-colours add-on, from Salla's billing events.
import db from "./db.js";

// What each thing a merchant can pay for unlocks. The add-on's slug is the one you set in the Portal.
const PLAN_FEATURES = ["printing"];
const ADDON_FEATURES = { "fonts-colors": ["more_styles"] };

const STATUS_FOR = {
  "app.trial.started": "trial",
  "app.subscription.started": "active",
  "app.subscription.renewed": "active",
  "app.subscription.canceled": "canceled",
  "app.trial.expired": "inactive",
  "app.trial.canceled": "inactive",
  "app.subscription.expired": "inactive",
};
export const isBillingEvent = (name) => name in STATUS_FOR;

// Store what happened. The access check below reads only what is stored.
export function applyBillingEvent(evt) {
  const d = evt.data;
  const itemType = d.item_type || "plan"; // trial payloads have no item_type: a trial is for the plan
  const itemSlug = d.item_slug || "";
  const stored = db.prepare("SELECT * FROM subscriptions WHERE merchant_id = ? AND item_type = ? AND item_slug = ?").get(evt.merchant, itemType, itemSlug);
  if (stored && evt.created_at < stored.event_at) return; // an older event that arrived late
  db.prepare(`INSERT INTO subscriptions (merchant_id, item_type, item_slug, status, end_date, event_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (merchant_id, item_type, item_slug) DO UPDATE SET status = excluded.status,
      end_date = COALESCE(excluded.end_date, end_date), event_at = excluded.event_at`)
    .run(evt.merchant, itemType, itemSlug, STATUS_FOR[evt.event], d.end_date ?? d.renew_date ?? null, evt.created_at);
}

// Salla sends times in Riyadh time with no zone ("2026-10-25 14:04:01"), or a bare date.
// Read them as +03:00, or a server running in UTC would be 3 hours off.
function endOf(date) {
  const s = String(date);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date(`${s}T23:59:59+03:00`); // a bare date means "through that day"
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(s)) return new Date(`${s.replace(" ", "T")}+03:00`);
  return new Date(s);
}

function isUsable(item, now = new Date()) {
  if (item.status === "active") return true;
  if (item.status === "trial") return !item.end_date || now <= endOf(item.end_date);
  if (item.status === "canceled") return item.end_date != null && now <= endOf(item.end_date); // paid through end_date
  return false;
}

export function features(merchantId) {
  const out = new Set();
  for (const item of db.prepare("SELECT * FROM subscriptions WHERE merchant_id = ?").all(merchantId)) {
    if (!isUsable(item)) continue;
    (item.item_type === "plan" ? PLAN_FEATURES : ADDON_FEATURES[item.item_slug] ?? []).forEach((f) => out.add(f));
  }
  // An add-on adds to a plan; on its own it unlocks nothing.
  if (!out.has("printing")) out.clear();
  return out;
}
