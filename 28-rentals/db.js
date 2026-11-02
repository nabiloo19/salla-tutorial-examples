// The app's data in SQLite:
//   stores         installed stores and their tokens
//   deliveries  webhook deliveries already handled, so a retried webhook is processed once
//   subscriptions  each store's plan and add-ons, from Salla's billing events
//   drift          differences found when checking our plan copy against Salla
//   rental_items   the products the merchant rents out, with the daily price
//   bookings       the days each customer booked, from hold to returned
import Database from "better-sqlite3";

const db = new Database(process.env.DB_FILE || "rentals.db");
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS stores (
  merchant_id INTEGER PRIMARY KEY,
  access_token TEXT NOT NULL,
  refresh_token TEXT,
  expires_at INTEGER,
  synced_at TEXT
);
CREATE TABLE IF NOT EXISTS deliveries (hash TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS subscriptions (
  merchant_id INTEGER NOT NULL,
  item_type TEXT NOT NULL,             -- plan | addon
  item_slug TEXT NOT NULL DEFAULT '',  -- '' for the plan, the add-on's slug otherwise
  status TEXT NOT NULL,                -- trial | active | canceled | inactive
  subscription_id INTEGER,
  plan_type TEXT,
  end_date TEXT,
  features TEXT NOT NULL DEFAULT '[]',
  store_type TEXT,
  event_at TEXT NOT NULL DEFAULT '',   -- created_at of the last event applied to this row
  PRIMARY KEY (merchant_id, item_type, item_slug)
);
CREATE TABLE IF NOT EXISTS drift (
  merchant_id INTEGER NOT NULL,
  direction TEXT NOT NULL,             -- open: access nobody paid for | closed: a paying merchant locked out
  item TEXT NOT NULL,
  found_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS rental_items (
  merchant_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  image TEXT NOT NULL DEFAULT '',
  price REAL NOT NULL,                 -- the product's price is the price per day
  units INTEGER NOT NULL,              -- how many of it the merchant can rent out at once
  min_days INTEGER NOT NULL DEFAULT 1,
  deposit_product_id INTEGER,          -- add-on: a product the merchant made for the deposit
  late_fee REAL NOT NULL DEFAULT 0,    -- add-on: per day late
  PRIMARY KEY (merchant_id, product_id)
);
CREATE TABLE IF NOT EXISTS bookings (
  code TEXT PRIMARY KEY,
  merchant_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  start_date TEXT NOT NULL,            -- YYYY-MM-DD, first day
  end_date TEXT NOT NULL,              -- YYYY-MM-DD, last day: due back by the end of it
  days INTEGER NOT NULL,
  paid_days INTEGER,                   -- the order line's quantity: one unit of the product is one day
  status TEXT NOT NULL,                -- hold | confirmed | returned | cancelled
  hold_until INTEGER,                  -- a hold is let go after this time if no order arrives
  order_id INTEGER,
  customer_name TEXT NOT NULL DEFAULT '',
  returned_on TEXT,
  late_days INTEGER NOT NULL DEFAULT 0,
  late_fee REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);`);

export default db;
