// The app's data in SQLite:
//   stores             installed stores and their tokens
//   deliveries  webhook deliveries already handled, so a retried webhook is processed once
//   suppliers          the merchant's suppliers
//   supplier_products  which supplier sends which product
//   purchase_orders    one per supplier per order, with its private link and tracking
import Database from "better-sqlite3";

const db = new Database(process.env.DB_FILE || "dropship.db");
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS stores (
  merchant_id INTEGER PRIMARY KEY,
  access_token TEXT NOT NULL,
  refresh_token TEXT,
  expires_at INTEGER,
  store_name TEXT NOT NULL DEFAULT '',
  store_email TEXT NOT NULL DEFAULT '',
  courier_id INTEGER                   -- this app's own shipping company in the store: supplier shipments go under it
);
CREATE TABLE IF NOT EXISTS deliveries (hash TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY,
  merchant_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT ''       -- for the WhatsApp link the merchant sends
);
CREATE TABLE IF NOT EXISTS supplier_products (
  merchant_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  supplier_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  image TEXT NOT NULL DEFAULT '',
  cost REAL NOT NULL DEFAULT 0,        -- what the merchant pays the supplier, for the profit line
  PRIMARY KEY (merchant_id, product_id)
);
CREATE TABLE IF NOT EXISTS purchase_orders (
  id INTEGER PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,          -- the supplier's private link
  merchant_id INTEGER NOT NULL,
  supplier_id INTEGER NOT NULL,
  order_id INTEGER NOT NULL,
  order_ref TEXT NOT NULL DEFAULT '',  -- the order number the customer sees
  lines TEXT NOT NULL,                 -- JSON: what this supplier ships
  ship_to TEXT NOT NULL,               -- JSON: receiver and address, what the supplier sees
  salla_ship TEXT NOT NULL DEFAULT '{}', -- JSON: the rest Salla needs for the shipment (email, coordinates, branch)
  cod_amount REAL,                     -- cash the supplier's courier collects, or null
  total REAL NOT NULL,
  cost REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',  -- new | accepted | shipped | problem | cancelled
  note TEXT NOT NULL DEFAULT '',
  carrier TEXT NOT NULL DEFAULT '',
  tracking_number TEXT NOT NULL DEFAULT '',
  tracking_link TEXT NOT NULL DEFAULT '',
  shipment_id INTEGER,                 -- the shipment in Salla, once it's recorded
  sync_error TEXT,                     -- why Salla refused it, shown to the merchant
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (order_id, supplier_id)
);`);

export default db;
