// The app's storage: one SQLite file. stores holds each installed store's tokens and its
// ERP connection; order_jobs is the queue of orders waiting to reach the ERP.
import Database from "better-sqlite3";

const db = new Database(process.env.DB_FILE || "erp-sync.db");
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS stores (
  merchant_id INTEGER PRIMARY KEY,
  access_token TEXT NOT NULL,
  refresh_token TEXT,
  expires_at INTEGER,
  settings TEXT NOT NULL DEFAULT '{}',   -- the ERP connection, from app.settings.updated
  last_sync TEXT                          -- when the last stock sync started
);
CREATE TABLE IF NOT EXISTS order_jobs (  -- orders waiting to reach the ERP: they survive a restart
  merchant_id INTEGER NOT NULL,
  order_id INTEGER NOT NULL,
  order_json TEXT NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL,               -- not before this time (ms)
  status TEXT NOT NULL DEFAULT 'waiting', -- waiting | sent | failed
  error TEXT,
  PRIMARY KEY (merchant_id, order_id)     -- Salla may deliver an order twice: it's queued once
);`);

export default db;
