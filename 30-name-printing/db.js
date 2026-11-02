// The app's data in SQLite:
//   stores          installed stores and their tokens
//   deliveries  webhook deliveries already handled, so a retried webhook is processed once
//   subscriptions   each store's plan and add-ons, from Salla's billing events
//   print_products  the products the merchant turned name printing on for
//   print_jobs      one job per printed name, from the order
import Database from "better-sqlite3";

const db = new Database(process.env.DB_FILE || "printing.db");
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS stores (
  merchant_id INTEGER PRIMARY KEY,
  access_token TEXT NOT NULL,
  refresh_token TEXT,
  expires_at INTEGER
);
CREATE TABLE IF NOT EXISTS deliveries (hash TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS subscriptions (
  merchant_id INTEGER NOT NULL,
  item_type TEXT NOT NULL,             -- plan | addon
  item_slug TEXT NOT NULL DEFAULT '',  -- '' for the plan, the add-on's slug otherwise
  status TEXT NOT NULL,                -- trial | active | canceled | inactive
  end_date TEXT,
  event_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (merchant_id, item_type, item_slug)
);
CREATE TABLE IF NOT EXISTS print_products (
  merchant_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  image TEXT NOT NULL,
  x REAL NOT NULL DEFAULT 50,          -- centre of the text, % from the left of the photo
  y REAL NOT NULL DEFAULT 50,          -- % from the top
  size REAL NOT NULL DEFAULT 10,       -- text height, % of the photo's width
  max_chars INTEGER NOT NULL DEFAULT 12,
  PRIMARY KEY (merchant_id, product_id)
);
CREATE TABLE IF NOT EXISTS print_jobs (
  id INTEGER PRIMARY KEY,
  merchant_id INTEGER NOT NULL,
  order_id INTEGER NOT NULL,
  order_number TEXT NOT NULL DEFAULT '', -- reference_id: the number the merchant sees in the dashboard
  product_id INTEGER NOT NULL,
  quantity INTEGER NOT NULL,
  text TEXT NOT NULL,
  font TEXT NOT NULL,
  color TEXT NOT NULL,
  adjusted INTEGER NOT NULL DEFAULT 0, -- 1 when the order asked for a font or color the store doesn't have
  customer_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new',  -- new | printed | cancelled
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (order_id, product_id, text)
);`);

export default db;
