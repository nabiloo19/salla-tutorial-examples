// Storage for the Gift Registry, in one SQLite file:
//   stores  each connected store and its tokens (plus a refresh lock)
//   lists   one gift list per customer, found by its unguessable id in the link
//   items   the products on a list and how many are wanted
//   holds   a piece a friend is buying right now, with the code that ties it to their order
import crypto from "node:crypto";
import Database from "better-sqlite3";

const db = new Database(process.env.DB_FILE || "registry.db");
db.pragma("journal_mode = WAL");
db.pragma("busy_timeout = 5000");

db.exec(`
  CREATE TABLE IF NOT EXISTS stores (
    merchant_id   INTEGER PRIMARY KEY,
    name          TEXT,
    access_token  TEXT NOT NULL,
    refresh_token TEXT NOT NULL,
    expires_at    INTEGER NOT NULL,  -- milliseconds
    scope         TEXT,
    last_code     TEXT,              -- lets a reload of /callback say "already connected"
    lock_until    INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS lists (
    id          TEXT PRIMARY KEY,
    merchant_id INTEGER NOT NULL,
    owner_id    INTEGER NOT NULL,    -- the store customer who made the list
    owner_name  TEXT NOT NULL,
    title       TEXT NOT NULL,
    occasion    TEXT NOT NULL,       -- "wedding" or "baby"
    UNIQUE (merchant_id, owner_id)
  );
  CREATE TABLE IF NOT EXISTS items (
    id         INTEGER PRIMARY KEY,
    list_id    TEXT NOT NULL,
    product_id INTEGER NOT NULL,
    name       TEXT NOT NULL,
    image      TEXT,
    price      REAL,
    wanted     INTEGER NOT NULL,
    bought     INTEGER NOT NULL DEFAULT 0,
    UNIQUE (list_id, product_id)
  );
  CREATE TABLE IF NOT EXISTS holds (
    code        TEXT PRIMARY KEY,    -- travels in the cart item's notes, comes back in order.created
    item_id     INTEGER NOT NULL,
    customer_id INTEGER NOT NULL,
    expires_at  INTEGER NOT NULL,
    order_id    INTEGER              -- set once the order arrives
  );
`);

const HOLD_MINUTES = 30;
const randomId = (bytes) => crypto.randomBytes(bytes).toString("hex").toUpperCase();

// ---------- stores and tokens ----------

export function getStore(merchantId) {
  return db.prepare("SELECT * FROM stores WHERE merchant_id = ?").get(merchantId);
}

export function saveStore(merchantId, name, tokens, code) {
  db.prepare(`
    INSERT INTO stores (merchant_id, name, access_token, refresh_token, expires_at, scope, last_code)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (merchant_id) DO UPDATE SET name = excluded.name, access_token = excluded.access_token,
      refresh_token = excluded.refresh_token, expires_at = excluded.expires_at, scope = excluded.scope,
      last_code = excluded.last_code
  `).run(merchantId, name, tokens.access_token, tokens.refresh_token, tokens.expires_at, tokens.scope, code);
}

export function saveTokens(merchantId, tokens) {
  db.prepare("UPDATE stores SET access_token = ?, refresh_token = ?, expires_at = ? WHERE merchant_id = ?")
    .run(tokens.access_token, tokens.refresh_token, tokens.expires_at, merchantId);
}

export function isUsedCode(code) {
  return Boolean(db.prepare("SELECT 1 FROM stores WHERE last_code = ?").get(code));
}

// The refresh lock lives in the database, so it also holds across several server processes.
// It is a lease: if a process dies while holding it, it frees itself after 30 seconds.
export function takeRefreshLock(merchantId) {
  const now = Date.now();
  return db.prepare("UPDATE stores SET lock_until = ? WHERE merchant_id = ? AND lock_until < ?")
    .run(now + 30_000, merchantId, now).changes === 1;
}

export function releaseRefreshLock(merchantId) {
  db.prepare("UPDATE stores SET lock_until = 0 WHERE merchant_id = ?").run(merchantId);
}

export const forgetStore = db.transaction((merchantId) => {
  db.prepare("DELETE FROM holds WHERE item_id IN (SELECT items.id FROM items JOIN lists ON lists.id = items.list_id WHERE lists.merchant_id = ?)").run(merchantId);
  db.prepare("DELETE FROM items WHERE list_id IN (SELECT id FROM lists WHERE merchant_id = ?)").run(merchantId);
  db.prepare("DELETE FROM lists WHERE merchant_id = ?").run(merchantId);
  db.prepare("DELETE FROM stores WHERE merchant_id = ?").run(merchantId);
});

// ---------- gift lists ----------

export function findList(merchantId, listId) {
  return db.prepare("SELECT * FROM lists WHERE id = ? AND merchant_id = ?").get(listId, merchantId);
}

export function findListOf(merchantId, customerId) {
  return db.prepare("SELECT * FROM lists WHERE merchant_id = ? AND owner_id = ?").get(merchantId, customerId);
}

export function createList(merchantId, owner, title, occasion) {
  const id = randomId(5);
  db.prepare("INSERT INTO lists (id, merchant_id, owner_id, owner_name, title, occasion) VALUES (?, ?, ?, ?, ?, ?)")
    .run(id, merchantId, owner.id, owner.first_name, title, occasion);
  return findList(merchantId, id);
}

// Items with how many are still free: wanted, minus bought, minus live holds by other customers.
export function listItems(listId, customerId = 0) {
  return db.prepare(`
    SELECT items.*,
      (SELECT COUNT(*) FROM holds WHERE holds.item_id = items.id AND holds.order_id IS NULL
         AND holds.expires_at > @now AND holds.customer_id != @me) AS held,
      (SELECT code FROM holds WHERE holds.item_id = items.id AND holds.order_id IS NULL
         AND holds.expires_at > @now AND holds.customer_id = @me) AS my_hold
    FROM items WHERE list_id = @listId ORDER BY items.id
  `).all({ listId, me: customerId, now: Date.now() });
}

export function addItem(listId, product, wanted) {
  db.prepare(`
    INSERT INTO items (list_id, product_id, name, image, price, wanted) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (list_id, product_id) DO UPDATE SET wanted = excluded.wanted, name = excluded.name,
      image = excluded.image, price = excluded.price
  `).run(listId, product.id, product.name, product.image, product.price, wanted);
}

// An item leaves the list only while nobody has bought it or is buying it.
export function removeItem(listId, itemId) {
  return db.prepare(`
    DELETE FROM items WHERE id = ? AND list_id = ? AND bought = 0
      AND NOT EXISTS (SELECT 1 FROM holds WHERE item_id = items.id AND order_id IS NULL AND expires_at > ?)
  `).run(itemId, listId, Date.now()).changes === 1;
}

// A friend presses "buy". In one transaction: if a piece is still free, hold it for them.
// The transaction takes the write lock before it reads (.immediate), so two friends can't
// both get the last piece, even when they reach two different server processes.
const holdTx = db.transaction((listId, itemId, customerId) => {
  const item = listItems(listId, customerId).find((i) => i.id === itemId);
  if (!item) return { error: "not_found" };
  const expires = Date.now() + HOLD_MINUTES * 60_000;
  if (item.my_hold) {
    db.prepare("UPDATE holds SET expires_at = ? WHERE code = ?").run(expires, item.my_hold);
    return { item, code: item.my_hold };
  }
  if (item.bought + item.held >= item.wanted) return { error: item.bought >= item.wanted ? "already_bought" : "being_bought" };
  const code = randomId(4);
  db.prepare("INSERT INTO holds (code, item_id, customer_id, expires_at) VALUES (?, ?, ?, ?)").run(code, itemId, customerId, expires);
  return { item, code };
});
export const holdItem = (listId, itemId, customerId) => holdTx.immediate(listId, itemId, customerId);

// order.created brought a hold code back. Count the gift once, even if Salla sends the event twice.
const markTx = db.transaction((merchantId, code, productId, orderId) => {
  const hold = db.prepare(`
    SELECT holds.*, items.product_id FROM holds
    JOIN items ON items.id = holds.item_id JOIN lists ON lists.id = items.list_id
    WHERE holds.code = ? AND lists.merchant_id = ?
  `).get(code, merchantId);
  if (!hold || hold.product_id !== productId || hold.order_id) return false;
  db.prepare("UPDATE holds SET order_id = ? WHERE code = ?").run(orderId, code);
  db.prepare("UPDATE items SET bought = bought + 1 WHERE id = ?").run(hold.item_id);
  return true;
});
export const markBought = (merchantId, code, productId, orderId) => markTx.immediate(merchantId, code, productId, orderId);
