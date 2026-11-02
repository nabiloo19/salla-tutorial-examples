// ERP Sync: a private app that keeps one merchant's Salla store and their ERP in step.
//   - Stock flows ERP -> Salla every 15 minutes (sync.js, syncStock).
//   - Every new order flows Salla -> ERP through a queue that survives restarts (sync.js, workOrders).
// This file receives Salla's webhooks and starts both loops.
//
// Files: server.js (webhooks and timers), db.js (the SQLite tables), sync.js (the two syncs),
// salla.js (Merchant API calls with token refresh), mock-erp.js (a pretend ERP for testing).
// Needs .env: SALLA_CLIENT_ID, SALLA_CLIENT_SECRET, SALLA_WEBHOOK_SECRET (Partners Portal > your app).
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import db from "./db.js";
import { syncStock, queueOrder, workOrders } from "./sync.js";

for (const key of ["SALLA_CLIENT_ID", "SALLA_CLIENT_SECRET", "SALLA_WEBHOOK_SECRET"]) {
  if (!process.env[key]) throw new Error(`Missing ${key} in .env`);
}

const app = express();

// Salla signs each webhook with HMAC-SHA256 of the raw body and your webhook secret,
// sent in X-Salla-Signature. Compared in constant time.
function isFromSalla(raw, signature) {
  const expected = crypto.createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET).update(raw).digest("hex");
  const a = Buffer.from(expected), b = Buffer.from(String(signature || ""));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

app.post("/webhooks/salla", express.raw({ type: "*/*" }), (req, res) => {
  if (!isFromSalla(req.body, req.get("X-Salla-Signature"))) return res.status(401).json({ error: "bad_signature" });
  const event = JSON.parse(req.body.toString("utf8"));

  // Easy Mode: the store's tokens arrive in this event on install. expires is in seconds.
  if (event.event === "app.store.authorize") {
    const { access_token, refresh_token, expires } = event.data;
    db.prepare(`INSERT INTO stores (merchant_id, access_token, refresh_token, expires_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (merchant_id) DO UPDATE SET access_token = excluded.access_token,
        refresh_token = excluded.refresh_token, expires_at = excluded.expires_at`)
      .run(event.merchant, access_token, refresh_token, expires * 1000);
  }
  if (event.event === "app.settings.updated") {
    // The merchant saved the ERP connection: keep it, and run a first sync right away.
    db.prepare("UPDATE stores SET settings = ? WHERE merchant_id = ?").run(JSON.stringify(event.data.settings || {}), event.merchant);
    syncStock(event.merchant).catch((err) => console.error("First sync failed:", err.message));
  }
  // Answer at once and let the queue talk to the ERP, so a slow ERP never makes Salla retry.
  if (event.event === "order.created") queueOrder(event.merchant, event.data);
  if (event.event === "app.uninstalled") {
    db.prepare("DELETE FROM stores WHERE merchant_id = ?").run(event.merchant);
    db.prepare("DELETE FROM order_jobs WHERE merchant_id = ?").run(event.merchant);
  }
  res.json({ ok: true });
});

// Stock every 15 minutes, for every store with an ERP connection. Orders every 10 seconds.
setInterval(async () => {
  for (const { merchant_id } of db.prepare("SELECT merchant_id FROM stores").all()) {
    await syncStock(merchant_id).catch((err) => console.error("Stock sync failed for store", merchant_id, err.message));
  }
}, Number(process.env.SYNC_EVERY_MINUTES || 15) * 60_000);
setInterval(() => workOrders().catch((err) => console.error(err.message)), 10_000);

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`ERP Sync is running on http://localhost:${port}`));
