// The rental logic: day math in Saudi time, holding dates while the customer checks out, and
// confirming, cancelling or returning a booking from the order's events.
import crypto from "node:crypto";
import db from "./db.js";
import { canUse, itemLimit } from "./billing.js";

const HOLD_MINUTES = 30;   // time to finish checkout before the dates are let go
const MAX_DAYS = 60;

// ---------- dates: plain "YYYY-MM-DD" days, counted in Saudi time ----------

export const today = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);

export function isDay(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) return false;
  return new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s; // rejects 2026-02-30
}

const dayNumber = (s) => Date.parse(s + "T00:00:00Z") / 86_400_000;
const addDays = (s, n) => new Date((dayNumber(s) + n) * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (a, b) => dayNumber(b) - dayNumber(a);

// ---------- availability: how many units are out on each day ----------

// Confirmed bookings and holds that haven't run out both take a unit.
const taken = db.prepare(`SELECT start_date, end_date FROM bookings
  WHERE merchant_id = ? AND product_id = ? AND start_date <= ? AND end_date >= ?
    AND (status = 'confirmed' OR (status = 'hold' AND hold_until > ?))`);

function outPerDay(merchantId, productId, from, to) {
  const out = {};
  for (const b of taken.all(merchantId, productId, to, from, Date.now())) {
    const first = b.start_date > from ? b.start_date : from;
    const last = b.end_date < to ? b.end_date : to;
    for (let d = first; d <= last; d = addDays(d, 1)) out[d] = (out[d] || 0) + 1;
  }
  return out;
}

// The days in the next 120 when every unit is out, for the date picker.
export function fullDays(merchantId, item) {
  const from = today(), to = addDays(from, 120);
  const out = outPerDay(merchantId, item.product_id, from, to);
  return Object.keys(out).filter((d) => out[d] >= item.units).sort();
}

// ---------- the customer picks dates: hold them while they check out ----------

export const getItem = (merchantId, productId) =>
  db.prepare("SELECT * FROM rental_items WHERE merchant_id = ? AND product_id = ?").get(merchantId, productId);

// Can customers rent this product right now? The plan must be usable, and without the
// "more-items" add-on only the first 5 products the merchant added stay rentable.
export function rentableItem(merchantId, productId) {
  const item = getItem(merchantId, productId);
  if (!item || !canUse(merchantId, "rentals")) return null;
  const rank = db.prepare("SELECT COUNT(*) AS n FROM rental_items WHERE merchant_id = ? AND rowid <= (SELECT rowid FROM rental_items WHERE merchant_id = ? AND product_id = ?)")
    .get(merchantId, merchantId, productId).n;
  return rank <= itemLimit(merchantId) ? item : null;
}

export const holdDates = db.transaction((merchantId, productId, start, end) => {
  const item = rentableItem(merchantId, productId);
  if (!item) return { error: "not_rentable", status: 404 };
  if (!isDay(start) || !isDay(end) || start < today() || end < start) return { error: "bad_dates", status: 422 };
  const days = daysBetween(start, end) + 1;
  if (days < item.min_days) return { error: "too_short", status: 422, min_days: item.min_days };
  if (days > MAX_DAYS) return { error: "too_long", status: 422 };

  const out = outPerDay(merchantId, productId, start, end);
  if (Object.values(out).some((n) => n >= item.units)) return { error: "not_available", status: 409 };

  const code = crypto.randomBytes(4).toString("hex").toUpperCase();
  db.prepare(`INSERT INTO bookings (code, merchant_id, product_id, start_date, end_date, days, status, hold_until)
    VALUES (?, ?, ?, ?, ?, ?, 'hold', ?)`).run(code, merchantId, productId, start, end, days, Date.now() + HOLD_MINUTES * 60_000);

  const deposit = canUse(merchantId, "deposits") && item.deposit_product_id ? item.deposit_product_id : null;
  return {
    code, days, price: item.price, deposit_product_id: deposit,
    // The note rides on the cart item. Salla sends it back to us in order.created.
    notes: `#RENT-${code} تأجير من ${start} إلى ${end}`,
  };
});

// ---------- the order arrives: the hold becomes a booking ----------

export function confirmFromOrder(merchantId, order) {
  let confirmed = 0;
  for (const line of order.items || []) {
    const match = /#RENT-([0-9A-F]{8})\b/.exec(String(line.notes || ""));
    if (!match) continue;
    // Matched by code AND product, so a note copied onto another product confirms nothing.
    // The quantity is the number of days paid for. The customer can lower it in the cart,
    // so we store it and the merchant's page flags a booking that paid for fewer days.
    confirmed += db.prepare(`UPDATE bookings SET status = 'confirmed', order_id = ?, customer_name = ?, paid_days = ?, hold_until = NULL
      WHERE code = ? AND merchant_id = ? AND product_id = ? AND status = 'hold'`)
      .run(order.id, String(order.customer?.first_name || "").slice(0, 40), Math.floor(Number(line.quantity) || 0),
        match[1], merchantId, Number(line.product?.id)).changes;
  }
  return confirmed;
}

export function cancelOrder(merchantId, orderId) {
  return db.prepare(`UPDATE bookings SET status = 'cancelled' WHERE merchant_id = ? AND order_id = ? AND status = 'confirmed'`)
    .run(merchantId, orderId).changes;
}

// ---------- the item comes back: late days, and a late fee if the store has the add-on ----------

export function markReturned(merchantId, code, returnedOn = today()) {
  const b = db.prepare("SELECT * FROM bookings WHERE code = ? AND merchant_id = ? AND status = 'confirmed'").get(code, merchantId);
  if (!b) return null;
  const lateDays = Math.max(0, daysBetween(b.end_date, returnedOn));
  const item = getItem(merchantId, b.product_id);
  const lateFee = canUse(merchantId, "deposits") && item ? lateDays * item.late_fee : 0;
  db.prepare("UPDATE bookings SET status = 'returned', returned_on = ?, late_days = ?, late_fee = ? WHERE code = ?")
    .run(returnedOn, lateDays, lateFee, code);
  return { late_days: lateDays, late_fee: lateFee };
}
