// The app's data in SQLite:
//   stores    installed stores
//   deliveries  webhook deliveries already handled, so a retried webhook is processed once
//   plans     each store's plan, from Salla's billing events
//   raffles   the merchant's raffles (dates, prize)
//   entries   one entry per eligible order
//   draws     each draw: the winning order, the ticket and the total chances
import Database from "better-sqlite3";

const db = new Database(process.env.DB_FILE || "raffle.db");
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS stores (merchant_id INTEGER PRIMARY KEY);
CREATE TABLE IF NOT EXISTS deliveries (hash TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS plans (
  merchant_id INTEGER PRIMARY KEY,
  plan TEXT,                         -- basic | pro, matched from the price; null during a trial
  status TEXT NOT NULL,              -- trial | active | canceled | inactive
  start_date TEXT,                   -- the current billing period
  end_date TEXT,
  event_at TEXT NOT NULL DEFAULT ''  -- created_at of the last event applied
);
CREATE TABLE IF NOT EXISTS raffles (
  id INTEGER PRIMARY KEY,
  merchant_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  prize TEXT NOT NULL,
  every_amount REAL NOT NULL,        -- one chance for every this many riyals in an order
  ends_at TEXT NOT NULL,             -- ISO time; orders after it don't enter
  status TEXT NOT NULL DEFAULT 'open', -- open | drawn | closed
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS entries (
  raffle_id INTEGER NOT NULL,
  merchant_id INTEGER NOT NULL,
  order_id INTEGER NOT NULL,
  order_number TEXT NOT NULL DEFAULT '',  -- reference_id: the number the merchant sees in the dashboard
  customer_id INTEGER,
  first_name TEXT NOT NULL DEFAULT '',
  last_name TEXT NOT NULL DEFAULT '',
  mobile TEXT NOT NULL DEFAULT '',
  chances INTEGER NOT NULL,
  void INTEGER NOT NULL DEFAULT 0,   -- 1 once the order is cancelled or refunded
  PRIMARY KEY (raffle_id, order_id)
);
CREATE TABLE IF NOT EXISTS draws (
  id INTEGER PRIMARY KEY,
  merchant_id INTEGER NOT NULL,
  raffle_id INTEGER NOT NULL,
  order_id INTEGER NOT NULL,         -- the winning entry
  ticket INTEGER NOT NULL,           -- the random number that picked it
  total_chances INTEGER NOT NULL,
  drawn_at TEXT NOT NULL             -- ISO time; this is what the monthly quota counts
);`);

export default db;
