// Our copy of each store's orders: just what the reports need (total, cash on delivery or not, time).
// Reports read this copy, never the Merchant API, so the dashboard never waits for Salla.
import Database from "better-sqlite3";

const db = new Database(process.env.DB_FILE || "reports.db");
db.exec(`CREATE TABLE IF NOT EXISTS orders (
  merchant_id INTEGER NOT NULL,
  order_id INTEGER NOT NULL,
  total REAL NOT NULL,
  is_cod INTEGER NOT NULL,
  created_at TEXT NOT NULL,              -- "2026-10-14 09:25:58", UTC, SQLite's own format
  PRIMARY KEY (merchant_id, order_id)
)`);

const save = db.prepare("INSERT OR IGNORE INTO orders VALUES (?, ?, ?, ?, ?)"); // a retried delivery changes nothing
const sqliteTime = (ms) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");

// A new order from the order.created webhook.
export function saveOrder(merchantId, o) {
  save.run(merchantId, o.id, Number(o.amounts?.total?.amount ?? o.total?.amount ?? 0), o.payment_method === "cod" ? 1 : 0, sqliteTime(Date.now()));
}

// On install, copy the store's recent orders once, so the charts aren't empty on day one.
export async function backfillOrders(merchantId, accessToken) {
  // Up to 200 recent orders (4 pages of 50): enough for the last 60 days of a small store.
  for (let page = 1; page <= 4; page++) {
    const res = await fetch(`https://api.salla.dev/admin/v2/orders?per_page=50&page=${page}`, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
    });
    if (!res.ok) throw new Error(`orders ${res.status}`);
    const { data = [], pagination } = await res.json();
    for (const o of data) {
      // The orders list gives the store's time (Riyadh) without a zone: "+03:00" makes it a real moment.
      const at = Date.parse(o.date.date.slice(0, 19).replace(" ", "T") + "+03:00");
      save.run(merchantId, o.id, Number(o.total?.amount ?? 0), o.payment_method === "cod" ? 1 : 0, sqliteTime(at));
    }
    if (!pagination || page >= pagination.totalPages) break;
  }
}

export function forgetStore(merchantId) {
  db.prepare("DELETE FROM orders WHERE merchant_id = ?").run(merchantId);
}

export default db;
