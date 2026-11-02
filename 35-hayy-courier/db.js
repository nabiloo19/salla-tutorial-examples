// The courier's data, in one SQLite file:
//   merchants        stores that installed the app, with their Salla tokens
//   shipments        every label: AWB, status, the PIN the customer gives the driver, the public
//                    tokens for the tracking page and the label PDF, price, window and addresses
//   shipment_events  each status change, shown on the tracking page
import Database from "better-sqlite3";

export const db = new Database(process.env.DB_FILE || "courier.db");
db.pragma("journal_mode = WAL");

db.exec(`
  CREATE TABLE IF NOT EXISTS merchants (
    merchant_id   INTEGER PRIMARY KEY,
    access_token  TEXT,
    refresh_token TEXT,
    expires_at    INTEGER,
    active        INTEGER NOT NULL DEFAULT 1,
    joined_at     TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS shipments (
    salla_id      INTEGER PRIMARY KEY,
    merchant_id   INTEGER NOT NULL,
    awb           TEXT NOT NULL UNIQUE,
    kind          TEXT NOT NULL,
    order_ref     TEXT,
    status        TEXT NOT NULL,
    pin           TEXT,
    track_token   TEXT NOT NULL UNIQUE,
    label_token   TEXT NOT NULL UNIQUE,
    cod_amount    REAL NOT NULL DEFAULT 0,
    boxes         INTEGER NOT NULL DEFAULT 1,
    cost          INTEGER NOT NULL,
    window        TEXT NOT NULL,
    ship_from     TEXT NOT NULL,
    ship_to       TEXT NOT NULL,
    description   TEXT,
    driver_name   TEXT,
    driver_mobile TEXT,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS shipment_events (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    salla_id INTEGER NOT NULL,
    status   TEXT NOT NULL,
    note     TEXT,
    at       TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);
