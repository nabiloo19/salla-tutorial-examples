// stores: each installed store's tokens and its function secret.
// onboarding: what the merchant saved in each step, one row per store.
import Database from "better-sqlite3";

const db = new Database(process.env.DB_FILE || "onboarding.db");
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS stores (
  merchant_id INTEGER PRIMARY KEY,
  access_token TEXT NOT NULL,
  refresh_token TEXT,
  expires_at INTEGER,
  function_secret TEXT NOT NULL      -- the store's own secret: the App Functions send it back
);
CREATE TABLE IF NOT EXISTS onboarding (
  merchant_id INTEGER PRIMARY KEY,   -- one row per store, one column per step
  account_email TEXT,
  api_key_encrypted TEXT,
  connected_at TEXT,
  business_json TEXT,
  notifications_json TEXT
);`);

export default db;
