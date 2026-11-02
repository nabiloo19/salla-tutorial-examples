// Sales Trend: a Report Builder report. It adds a daily sales chart to the merchant's Reports
// dashboard in Salla, comparing this period with the one before.
//
// How it works:
//   1. On install, Salla sends the store's access token (app.store.authorize).
//   2. rollup() reads the last 60 days of orders and keeps one sales total per day, ahead of time,
//      on install and every hour. The report never makes the dashboard wait for the Merchant API.
//   3. Salla's dashboard calls /reports/sales-trend with a report token; we ask Salla which store
//      it belongs to, then answer with the daily totals in the shape Report Builder expects.
//
// Needs .env: SALLA_APP_ID and SALLA_WEBHOOK_SECRET (Partners Portal > your app).
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import Database from "better-sqlite3";

for (const key of ["SALLA_APP_ID", "SALLA_WEBHOOK_SECRET"]) {
  if (!process.env[key]) throw new Error(`Missing ${key} in .env`);
}

const db = new Database(process.env.DB_FILE || "trend.db");
db.exec(`
CREATE TABLE IF NOT EXISTS stores (
  merchant_id INTEGER PRIMARY KEY,
  access_token TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS daily_sales (  -- the rollup: one row per store per day
  store_id INTEGER NOT NULL,
  day TEXT NOT NULL,                      -- YYYY-MM-DD, Riyadh time
  value REAL NOT NULL,
  PRIMARY KEY (store_id, day)
);`);

const app = express();
const riyadhDay = (ms) => new Date(ms + 3 * 3600_000).toISOString().slice(0, 10);

// ---------- 1. Webhooks: keep the store's token ----------

function isFromSalla(raw, signature) {
  const expected = crypto.createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET).update(raw).digest("hex");
  const a = Buffer.from(expected), b = Buffer.from(String(signature || ""));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

app.post("/webhooks/salla", express.raw({ type: "*/*" }), (req, res) => {
  if (!isFromSalla(req.body, req.get("X-Salla-Signature"))) return res.status(401).json({ error: "bad_signature" });
  res.json({ ok: true }); // answer fast, then do the work

  const event = JSON.parse(req.body.toString("utf8"));
  if (event.event === "app.store.authorize") {
    db.prepare(`INSERT INTO stores (merchant_id, access_token) VALUES (?, ?)
      ON CONFLICT (merchant_id) DO UPDATE SET access_token = excluded.access_token`).run(event.merchant, event.data.access_token);
    rollup(event.merchant).catch((err) => console.error("rollup failed", event.merchant, err.message));
  }
  if (event.event === "app.uninstalled") {
    db.prepare("DELETE FROM stores WHERE merchant_id = ?").run(event.merchant);
    db.prepare("DELETE FROM daily_sales WHERE store_id = ?").run(event.merchant);
  }
});

// ---------- 2. The rollup: sum each day's orders ahead of time ----------

// Reads the last 60 days of orders (newest first) and stores one total per day.
// It runs on install and every hour, never while the dashboard waits.
async function rollup(storeId) {
  const store = db.prepare("SELECT access_token FROM stores WHERE merchant_id = ?").get(storeId);
  if (!store) return;
  const from = riyadhDay(Date.now() - 59 * 86_400_000);
  const byDay = {};
  for (let page = 1; page <= 40; page++) {
    const res = await fetch(`https://api.salla.dev/admin/v2/orders?per_page=50&page=${page}`, {
      headers: { Authorization: `Bearer ${store.access_token}`, Accept: "application/json" },
    });
    if (!res.ok) throw new Error(`orders ${res.status}`);
    const { data = [], pagination } = await res.json();
    let older = false;
    for (const o of data) {
      // Order dates are Riyadh time without a zone: "+03:00" makes them a real moment.
      const day = riyadhDay(Date.parse(o.date.date.slice(0, 19).replace(" ", "T") + "+03:00"));
      if (day < from) { older = true; continue; }
      byDay[day] = (byDay[day] || 0) + Number(o.total?.amount ?? 0);
    }
    if (older || !pagination || page >= pagination.totalPages) break;
  }
  db.transaction(() => {
    db.prepare("DELETE FROM daily_sales WHERE store_id = ? AND day >= ?").run(storeId, from);
    const save = db.prepare("INSERT INTO daily_sales (store_id, day, value) VALUES (?, ?, ?)");
    for (const [day, value] of Object.entries(byDay)) save.run(storeId, day, Math.round(value * 100) / 100);
  })();
  console.log("Rolled up store", storeId, Object.keys(byDay).length, "days");
}

setInterval(async () => {
  for (const { merchant_id } of db.prepare("SELECT merchant_id FROM stores").all()) {
    await rollup(merchant_id).catch((err) => console.error("rollup failed", merchant_id, err.message));
  }
}, 60 * 60 * 1000);

// ---------- 3. The report ----------

// Every call carries a rolling report token. Salla says which store it belongs to.
async function verifyReportToken(token) {
  const res = await fetch("https://api.salla.dev/exchange-authority/v1/introspect", {
    method: "POST",
    headers: { "Content-Type": "application/json", "S-Source": process.env.SALLA_APP_ID },
    body: JSON.stringify({ token, subject: "report-builder" }),
  });
  if (!res.ok) return null;
  const { data } = await res.json();
  if (String(data?.app_id) !== String(process.env.SALLA_APP_ID)) return null; // a token minted for another app
  return data; // { store_id, app_id, user_id, partner_id, exp }
}

// A fast read of numbers that already exist: one value per day, 0 for a day with no sales.
function getDailySales(storeId, days, endsDaysAgo = 0) {
  const last = Date.now() - endsDaysAgo * 86_400_000;
  const rows = db.prepare("SELECT day, value FROM daily_sales WHERE store_id = ? AND day BETWEEN ? AND ?")
    .all(storeId, riyadhDay(last - (days - 1) * 86_400_000), riyadhDay(last));
  const byDay = new Map(rows.map((r) => [r.day, r.value]));
  return Array.from({ length: days }, (_, i) => {
    const date = riyadhDay(last - (days - 1 - i) * 86_400_000);
    return { date, value: byDay.get(date) || 0 };
  });
}

const sum = (days) => Math.round(days.reduce((s, d) => s + d.value, 0) * 100) / 100;

// The dashboard calls from Salla's domain. Without these headers the Portal preview fails.
app.use("/reports", (req, res, next) => {
  res.set({
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Authorization",
    "Access-Control-Allow-Methods": "GET",
  });
  if (req.method === "OPTIONS") return res.status(204).end();
  next();
});

app.get("/reports/sales-trend", async (req, res) => {
  const token = String(req.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const auth = token ? await verifyReportToken(token) : null;
  if (!auth?.store_id) return res.status(401).json({ error: "unauthorized" });

  const daily = getDailySales(auth.store_id, 30);
  const before = sum(getDailySales(auth.store_id, 30, 30)); // the 30 days before: like with like
  const total = sum(daily);
  const change = before ? Math.round(((total - before) / before) * 1000) / 10 : 0;

  res.json({ data: { value: total, change, unit: "SAR", plot: daily } }); // the report reads everything under "data"
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`Sales Trend is running on http://localhost:${port}`));
