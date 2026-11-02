// The app's data in SQLite: store tokens, the merchant's group deals, the customer groups and their
// members, and the coupons made when a group fills. Merchant functions always take the merchant from
// the session, customer functions the customer Salla confirmed.
import Database from "better-sqlite3";
import crypto from "node:crypto";

// Every row carries merchant_id, and every query filters by it.
export const db = new Database("group-buying.db");
db.pragma("journal_mode = WAL"); // lets the server and the attack test use the file at the same time
db.exec(`
CREATE TABLE IF NOT EXISTS stores (
  merchant_id INTEGER PRIMARY KEY,
  access_token TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS deals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  merchant_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  product_name TEXT NOT NULL,
  product_image TEXT NOT NULL DEFAULT '',
  regular_price REAL NOT NULL,
  group_price REAL NOT NULL,
  group_size INTEGER NOT NULL,
  hours INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS one_live_deal_per_product ON deals (merchant_id, product_id) WHERE active = 1;
CREATE TABLE IF NOT EXISTS buying_groups (
  id TEXT PRIMARY KEY,
  deal_id INTEGER NOT NULL,
  merchant_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  completed_at INTEGER
);
CREATE TABLE IF NOT EXISTS members (
  group_id TEXT NOT NULL,
  customer_id INTEGER NOT NULL,
  first_name TEXT NOT NULL DEFAULT '',
  joined_at INTEGER NOT NULL,
  coupon_code TEXT,
  PRIMARY KEY (group_id, customer_id)
);
`);

// ---------- store tokens (from the app.store.authorize webhook) ----------

export function saveTokens(merchantId, { access_token, refresh_token, expires_at }) {
  db.prepare(`INSERT INTO stores (merchant_id, access_token, refresh_token, expires_at) VALUES (?, ?, ?, ?)
    ON CONFLICT (merchant_id) DO UPDATE SET access_token = excluded.access_token,
    refresh_token = excluded.refresh_token, expires_at = excluded.expires_at`)
    .run(merchantId, access_token, refresh_token, expires_at);
}

export const getStore = (merchantId) => db.prepare("SELECT * FROM stores WHERE merchant_id = ?").get(merchantId);

export function forgetStore(merchantId) {
  db.prepare("DELETE FROM members WHERE group_id IN (SELECT id FROM buying_groups WHERE merchant_id = ?)").run(merchantId);
  for (const table of ["buying_groups", "deals", "stores"]) {
    db.prepare(`DELETE FROM ${table} WHERE merchant_id = ?`).run(merchantId);
  }
}

// ---------- group rules ----------

// A group is open until it fills (completed) or its time runs out (expired).
export function status(group, now = Date.now()) {
  if (group.completed_at) return "completed";
  return now >= group.ends_at ? "expired" : "open";
}

const membersOf = db.prepare("SELECT customer_id, first_name, joined_at, coupon_code FROM members WHERE group_id = ? ORDER BY joined_at");

export function getGroup(groupId) {
  const group = db.prepare(`SELECT g.*, d.product_id, d.product_name, d.group_size, d.group_price, d.regular_price
    FROM buying_groups g JOIN deals d ON d.id = g.deal_id WHERE g.id = ?`).get(String(groupId));
  return group ? { ...group, members: membersOf.all(group.id) } : null;
}

// ---------- merchant side: always scoped to the merchant from the session ----------

export function createDeal(merchantId, product, { groupSize, groupPrice, hours }, now = Date.now()) {
  const { lastInsertRowid } = db.prepare(`INSERT INTO deals
    (merchant_id, product_id, product_name, product_image, regular_price, group_price, group_size, hours, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(merchantId, product.id, product.name, product.image, product.price, groupPrice, groupSize, hours, now);
  return db.prepare("SELECT * FROM deals WHERE id = ?").get(lastInsertRowid);
}

export function stopDeal(merchantId, dealId) {
  return db.prepare("UPDATE deals SET active = 0 WHERE id = ? AND merchant_id = ?").run(dealId, merchantId).changes;
}

export function overview(merchantId, now = Date.now()) {
  const deals = db.prepare("SELECT * FROM deals WHERE merchant_id = ? AND active = 1 ORDER BY created_at DESC").all(merchantId);
  const groups = db.prepare(`SELECT g.id FROM buying_groups g WHERE g.merchant_id = ? ORDER BY g.created_at DESC LIMIT 100`)
    .all(merchantId)
    .map(({ id }) => {
      const g = getGroup(id);
      return {
        id: g.id, product_name: g.product_name, group_size: g.group_size, group_price: g.group_price,
        status: status(g, now), ends_at: g.ends_at, completed_at: g.completed_at,
        members: g.members.map((m) => ({ first_name: m.first_name, has_coupon: Boolean(m.coupon_code) })),
      };
    });
  return { deals, groups };
}

// ---------- customer side: the customer comes from Salla's answer, never from the browser ----------

export const findLiveDeal = (merchantId, productId) =>
  db.prepare("SELECT * FROM deals WHERE merchant_id = ? AND product_id = ? AND active = 1").get(merchantId, productId);

// One open group per customer per deal: starting again returns the group they already have.
export const startGroup = db.transaction((deal, customer, now = Date.now()) => {
  const mine = db.prepare(`SELECT g.id FROM buying_groups g JOIN members m ON m.group_id = g.id
    WHERE g.deal_id = ? AND m.customer_id = ? AND g.completed_at IS NULL AND g.ends_at > ?`).get(deal.id, customer.id, now);
  if (mine) return getGroup(mine.id);

  const id = crypto.randomBytes(9).toString("base64url"); // goes in the share link, so it must be hard to guess
  db.prepare("INSERT INTO buying_groups (id, deal_id, merchant_id, created_at, ends_at) VALUES (?, ?, ?, ?, ?)")
    .run(id, deal.id, deal.merchant_id, now, now + deal.hours * 3_600_000);
  db.prepare("INSERT INTO members (group_id, customer_id, first_name, joined_at) VALUES (?, ?, ?, ?)")
    .run(id, customer.id, customer.first_name, now);
  return getGroup(id);
});

// Runs as one transaction, so two customers can't both take the last seat.
export const joinGroup = db.transaction((groupId, merchantId, customer, now = Date.now()) => {
  const group = getGroup(groupId);
  if (!group || group.merchant_id !== merchantId) return { error: "not_found" };
  if (group.members.some((m) => m.customer_id === customer.id)) return { group }; // already in
  if (status(group, now) !== "open") return { error: status(group, now), group };

  db.prepare("INSERT INTO members (group_id, customer_id, first_name, joined_at) VALUES (?, ?, ?, ?)")
    .run(group.id, customer.id, customer.first_name, now);
  const filled = group.members.length + 1 >= group.group_size;
  if (filled) db.prepare("UPDATE buying_groups SET completed_at = ? WHERE id = ?").run(now, group.id);
  return { group: getGroup(group.id), filled };
});

export function saveCoupon(groupId, customerId, code) {
  db.prepare("UPDATE members SET coupon_code = ? WHERE group_id = ? AND customer_id = ? AND coupon_code IS NULL")
    .run(code, groupId, customerId);
}
