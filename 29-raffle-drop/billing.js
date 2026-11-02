// Plans and quotas: which plan the store is on (from app.subscription.* and app.trial.* events)
// and how many draws it has left this month.
import db from "./db.js";

// 1. The plans, as you priced them in the Partners Portal. Each price must be different:
// billing events carry no plan id, so the list price is how your server tells plans apart.
export const PLANS = [
  { key: "basic", price: 49, draws: 2 },
  { key: "pro", price: 99, draws: 8 },
];
export const TRIAL_DRAWS = 1;

function planFor(d) {
  // A coupon lowers price, not price_before_discount. With no discount, price_before_discount can be 0.
  const listPrice = Number(d.price_before_discount) || Number(d.price);
  const match = PLANS.find((p) => p.price === listPrice);
  if (match) return match.key;
  console.warn("No plan matches price", d.price_before_discount, d.price, d.plan_name); // a new price you haven't added yet
  return PLANS[0].key; // the smallest allowance until you add it
}

// 2. Billing events: store the plan and its period. Add-on events are for other features.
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

export function applyBillingEvent(evt) {
  const d = evt.data;
  if (d.item_type && d.item_type !== "plan") return; // trial payloads have no item_type: a trial is for the plan
  const stored = db.prepare("SELECT * FROM plans WHERE merchant_id = ?").get(evt.merchant);
  if (stored && evt.created_at < stored.event_at) return; // an older event that arrived late

  const status = STATUS_FOR[evt.event];
  const startsPeriod = evt.event === "app.subscription.started" || evt.event === "app.subscription.renewed";
  db.prepare(`INSERT INTO plans (merchant_id, plan, status, start_date, end_date, event_at) VALUES (@m, @plan, @status, @start, @end, @at)
    ON CONFLICT (merchant_id) DO UPDATE SET plan = excluded.plan, status = excluded.status,
      start_date = COALESCE(excluded.start_date, start_date), end_date = COALESCE(excluded.end_date, end_date), event_at = excluded.event_at`)
    .run({
      m: evt.merchant,
      plan: startsPeriod ? planFor(d) : status === "trial" ? null : stored?.plan ?? null, // cancel and expire keep the plan
      status,
      // A renewal starts the next period where the last one ended, if the event has no start date.
      start: startsPeriod || status === "trial" ? d.start_date ?? (evt.event === "app.subscription.renewed" ? stored?.end_date : null) ?? null : null,
      end: d.end_date ?? d.renew_date ?? null,
      at: evt.created_at,
    });
}

// 3. The quota: how many draws this store has in its current period, and how many it used.
// Salla sends times in Riyadh time with no zone ("2026-10-25 14:04:01"), or a bare date.
// Read them as +03:00, or a server running in UTC would be 3 hours off.
function sallaTime(value, endOfDay = false) {
  const s = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date(`${s}T${endOfDay ? "23:59:59" : "00:00:00"}+03:00`); // a bare date means "through that day"
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(s)) return new Date(`${s.replace(" ", "T")}+03:00`);
  return new Date(s);
}
const endOf = (date) => sallaTime(date, true);

function usable(p, now) {
  if (!p) return false;
  if (p.status === "active") return true;
  if (p.status === "trial") return !p.end_date || now <= endOf(p.end_date);
  if (p.status === "canceled") return p.end_date != null && now <= endOf(p.end_date); // paid through end_date
  return false;
}

export function quota(merchantId, now = new Date()) {
  const p = db.prepare("SELECT * FROM plans WHERE merchant_id = ?").get(merchantId);
  const on = usable(p, now);
  const limit = !on ? 0 : p.status === "trial" ? TRIAL_DRAWS : PLANS.find((x) => x.key === p.plan)?.draws ?? 0;

  // The period is the plan's billing period, so the count starts again when the plan renews.
  // No usable start date (some plans have none): count from the 1st of this month instead.
  let from = p?.start_date ? sallaTime(p.start_date) : null;
  if (!from || from > now) from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const used = db.prepare("SELECT COUNT(*) AS n FROM draws WHERE merchant_id = ? AND drawn_at >= ?").get(merchantId, from.toISOString()).n;

  return {
    plan: on ? (p.status === "trial" ? "trial" : p.plan) : null,
    status: p?.status ?? null,
    end_date: p?.end_date ?? null,
    limit,
    used,
    left: Math.max(0, limit - used),
    warn: limit > 0 && used >= limit * 0.8,    // 80%: tell the merchant before they hit the wall
    period_start: from.toISOString(),
  };
}
