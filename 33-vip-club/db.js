// The app's data in SQLite:
//   stores   installed stores and their tokens
//   deliveries  webhook deliveries already handled, so a retried webhook is processed once
//   clubs    each store's club: price, perks, the member customer group
//   members  each member and their status
//   charges  every monthly charge and its result
import Database from "better-sqlite3";

const db = new Database(process.env.DB_FILE || "vip-club.db");
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS stores (
  merchant_id INTEGER PRIMARY KEY,
  access_token TEXT NOT NULL,
  refresh_token TEXT,
  expires_at INTEGER,
  recurring_on INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS deliveries (hash TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS clubs (
  merchant_id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL,         -- the membership product: its price is the monthly fee
  product_name TEXT NOT NULL,
  product_url TEXT NOT NULL DEFAULT '',
  price REAL NOT NULL,
  discount INTEGER NOT NULL,           -- % off for members
  max_discount REAL NOT NULL,          -- most a member saves on one order, in SAR
  free_shipping INTEGER NOT NULL,
  code TEXT NOT NULL,                  -- the coupon members type at checkout
  group_id INTEGER,                    -- the store's customer group for members
  coupon_id INTEGER,
  coupon_expires TEXT
);
CREATE TABLE IF NOT EXISTS members (
  subscription_id INTEGER PRIMARY KEY, -- Salla's recurring subscription
  merchant_id INTEGER NOT NULL,
  customer_id INTEGER NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  mobile TEXT NOT NULL DEFAULT '',
  amount REAL,
  joined_at TEXT,
  valid_till TEXT,                     -- paid through this time
  status TEXT NOT NULL DEFAULT 'active', -- active | failed | cancelled | ended
  in_group INTEGER NOT NULL DEFAULT 0  -- 1 while the customer is in the members' group
);
CREATE TABLE IF NOT EXISTS charges (
  subscription_id INTEGER NOT NULL,
  valid_till TEXT NOT NULL,            -- the month being paid for
  merchant_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'sent', -- sent | succeeded | failed | unknown
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (subscription_id, valid_till)
);`);

export default db;
