// stores: each installed store's tokens and the secret its App Function sends back.
// wholesale_rules: the merchant's wholesale group and minimum order, from the onboarding step.
import Database from "better-sqlite3";

const db = new Database(process.env.DB_FILE || "wholesale.db");
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS stores (
  merchant_id     INTEGER PRIMARY KEY,
  access_token    TEXT NOT NULL,
  refresh_token   TEXT NOT NULL,
  expires_at      INTEGER NOT NULL,
  function_secret TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS wholesale_rules (
  merchant_id   INTEGER PRIMARY KEY,
  group_id      INTEGER NOT NULL,
  group_name    TEXT NOT NULL,
  minimum_type  TEXT NOT NULL CHECK (minimum_type IN ('amount', 'quantity')),
  minimum_value REAL NOT NULL,
  updated_at    TEXT NOT NULL
);`);

export function getStore(merchantId) {
  return db.prepare("SELECT * FROM stores WHERE merchant_id = ?").get(merchantId);
}

// Keeps the store's function secret if it already has one, so a reinstall doesn't break it.
export function saveStore(merchantId, { access_token, refresh_token, expires_at }, newSecret) {
  db.prepare(`INSERT INTO stores (merchant_id, access_token, refresh_token, expires_at, function_secret)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(merchant_id) DO UPDATE SET
      access_token = excluded.access_token, refresh_token = excluded.refresh_token, expires_at = excluded.expires_at`)
    .run(merchantId, access_token, refresh_token, expires_at, newSecret);
  return getStore(merchantId);
}

export function saveTokens(merchantId, { access_token, refresh_token, expires_at }) {
  db.prepare("UPDATE stores SET access_token = ?, refresh_token = ?, expires_at = ? WHERE merchant_id = ?")
    .run(access_token, refresh_token, expires_at, merchantId);
}

export function forgetStore(merchantId) {
  db.prepare("DELETE FROM stores WHERE merchant_id = ?").run(merchantId);
  db.prepare("DELETE FROM wholesale_rules WHERE merchant_id = ?").run(merchantId);
}

// The onboarding step can be saved many times: one row per store, the last save wins.
export function saveRule(merchantId, rule) {
  db.prepare(`INSERT INTO wholesale_rules (merchant_id, group_id, group_name, minimum_type, minimum_value, updated_at)
    VALUES (?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(merchant_id) DO UPDATE SET
      group_id = excluded.group_id, group_name = excluded.group_name,
      minimum_type = excluded.minimum_type, minimum_value = excluded.minimum_value, updated_at = excluded.updated_at`)
    .run(merchantId, rule.group_id, rule.group_name, rule.minimum_type, rule.minimum_value);
}

export function getRule(merchantId) {
  return db.prepare("SELECT * FROM wholesale_rules WHERE merchant_id = ?").get(merchantId);
}
