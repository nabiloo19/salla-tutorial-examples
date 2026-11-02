// The raffle itself: opening and closing, entries from orders (a cancelled order loses its entry),
// and the draw: a fair random ticket (crypto.randomInt) weighted by each entry's chances, recorded with the total.
import crypto from "node:crypto";
import db from "./db.js";
import { quota } from "./billing.js";

const MAX_CHANCES = 50; // per order, so one huge order can't drown everyone else

export const openRaffle = (merchantId) =>
  db.prepare("SELECT * FROM raffles WHERE merchant_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1").get(merchantId);

export function createRaffle(merchantId, { title, prize, every_amount, ends_at }) {
  if (openRaffle(merchantId)) return { error: "already_open", status: 409 };
  title = String(title || "").trim().slice(0, 80);
  prize = String(prize || "").trim().slice(0, 120);
  const every = Number(every_amount);
  const ends = new Date(String(ends_at || ""));
  if (title.length < 3 || prize.length < 2) return { error: "bad_text", status: 422 };
  if (!(every >= 1 && every <= 100000)) return { error: "bad_amount", status: 422 };
  if (isNaN(ends) || ends <= new Date() || ends - Date.now() > 92 * 864e5) return { error: "bad_end", status: 422 };
  const { lastInsertRowid } = db.prepare("INSERT INTO raffles (merchant_id, title, prize, every_amount, ends_at) VALUES (?, ?, ?, ?, ?)")
    .run(merchantId, title, prize, every, ends.toISOString());
  return { id: Number(lastInsertRowid) };
}

export function closeRaffle(merchantId, raffleId) {
  return db.prepare("UPDATE raffles SET status = 'closed' WHERE id = ? AND merchant_id = ? AND status != 'closed'").run(raffleId, merchantId).changes;
}

// ---------- entries: every order in the raffle's window earns chances ----------

export function enterOrder(merchantId, order, now = new Date()) {
  const raffle = openRaffle(merchantId);
  if (!raffle || now > new Date(raffle.ends_at)) return 0;
  const total = Number(order.amounts?.total?.amount) || 0;
  const chances = Math.min(MAX_CHANCES, Math.floor(total / raffle.every_amount));
  if (chances < 1 || !order.id) return 0;
  const c = order.customer || {};
  // INSERT OR IGNORE: the same order sent twice still counts once.
  return db.prepare(`INSERT OR IGNORE INTO entries (raffle_id, merchant_id, order_id, order_number, customer_id, first_name, last_name, mobile, chances)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(raffle.id, merchantId, order.id, String(order.reference_id ?? order.id), c.id ?? null,
    String(c.first_name || "").slice(0, 40), String(c.last_name || "").slice(0, 40),
    c.mobile ? `${c.mobile_code || ""}${c.mobile}` : "", chances).changes;
}

// A cancelled or refunded order loses its chances, even after a draw has been made.
export function voidOrder(merchantId, orderId) {
  return db.prepare("UPDATE entries SET void = 1 WHERE merchant_id = ? AND order_id = ?").run(merchantId, orderId).changes;
}

// ---------- the draw: fair, recorded, and it spends one draw from the plan ----------

export const drawWinner = db.transaction((merchantId, raffleId, now = new Date()) => {
  const raffle = db.prepare("SELECT * FROM raffles WHERE id = ? AND merchant_id = ?").get(raffleId, merchantId);
  if (!raffle || raffle.status === "closed") return { error: "not_found", status: 404 };

  // The check and the spend sit in one transaction, so two clicks at once can't both use the last draw.
  const q = quota(merchantId, now);
  if (q.left < 1) return { error: q.limit ? "quota_used" : "no_plan", status: 402, quota: q };

  // Earlier winners of this raffle are out, so "draw again" (a winner who didn't answer) picks someone new.
  const pool = db.prepare(`SELECT * FROM entries WHERE raffle_id = ? AND void = 0
    AND order_id NOT IN (SELECT order_id FROM draws WHERE raffle_id = ?) ORDER BY order_id`).all(raffleId, raffleId);
  const total = pool.reduce((sum, e) => sum + e.chances, 0);
  if (!total) return { error: "no_entries", status: 409 };

  // crypto.randomInt is uniform and unpredictable. Math.random is neither.
  const ticket = crypto.randomInt(total);
  let at = 0;
  const winner = pool.find((e) => (at += e.chances) > ticket);

  db.prepare("INSERT INTO draws (merchant_id, raffle_id, order_id, ticket, total_chances, drawn_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(merchantId, raffleId, winner.order_id, ticket, total, now.toISOString());
  db.prepare("UPDATE raffles SET status = 'drawn' WHERE id = ?").run(raffleId);
  return { winner, ticket, total, quota: quota(merchantId, now) };
});

// ---------- what the store's banner may show: no phone numbers, no last names ----------

export function publicRaffle(merchantId) {
  const raffle = db.prepare(`SELECT * FROM raffles WHERE merchant_id = ? AND status != 'closed'
    AND (status = 'open' OR created_at > datetime('now', '-30 days')) ORDER BY id DESC LIMIT 1`).get(merchantId);
  if (!raffle) return { active: false };
  const counts = db.prepare("SELECT COUNT(*) AS orders, COALESCE(SUM(chances), 0) AS chances FROM entries WHERE raffle_id = ? AND void = 0").get(raffle.id);
  const last = db.prepare(`SELECT e.first_name, e.last_name FROM draws d JOIN entries e ON e.raffle_id = d.raffle_id AND e.order_id = d.order_id
    WHERE d.raffle_id = ? ORDER BY d.id DESC LIMIT 1`).get(raffle.id);
  if (raffle.status === "open" && new Date(raffle.ends_at) < new Date() && !last) {
    return { active: true, state: "closing", title: raffle.title, prize: raffle.prize, entries: counts.orders };
  }
  return {
    active: true,
    state: last ? "won" : "open",
    title: raffle.title,
    prize: raffle.prize,
    every_amount: raffle.every_amount,
    ends_at: raffle.ends_at,
    entries: counts.orders,
    // "سارة العتيبي" shows as "سارة ع.": the initial skips "ال" so it means something.
    winner: last ? `${last.first_name} ${last.last_name.replace(/^ال/, "").slice(0, 1)}.`.replace(/ \.$/, "") : null,
  };
}
