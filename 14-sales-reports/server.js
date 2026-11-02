// Sales Reports: three Report Builder reports in the merchant's Reports dashboard in Salla:
// a 30-day summary, an orders-by-day-and-hour calendar, and order sizes (online vs cash on delivery).
//
// How it works:
//   1. We keep our own copy of the store's orders: the recent ones once on install, then every
//      new one from the order.created webhook (db.js).
//   2. Salla's dashboard asks this server for each report with a report token. We ask Salla which
//      store the token belongs to, then answer from the copy (reports.js), fast.
//
// Files: server.js (webhooks and report routes), db.js (the orders copy), reports.js (the three reports).
// Needs .env: SALLA_APP_ID and SALLA_WEBHOOK_SECRET (Partners Portal > your app).
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import { saveOrder, backfillOrders, forgetStore } from "./db.js";
import { summary, calendar, orderSizes } from "./reports.js";

for (const key of ["SALLA_APP_ID", "SALLA_WEBHOOK_SECRET"]) {
  if (!process.env[key]) throw new Error(`Missing ${key} in .env`);
}

const app = express();

// ---------- 1. Webhooks: keep a copy of the store's orders ----------

// HMAC-SHA256 of the raw body with your webhook secret, sent in X-Salla-Signature.
function isFromSalla(raw, signature) {
  const expected = crypto.createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET).update(raw).digest("hex");
  const a = Buffer.from(expected), b = Buffer.from(String(signature || ""));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

app.post("/webhooks/salla", express.raw({ type: "*/*" }), (req, res) => {
  if (!isFromSalla(req.body, req.get("X-Salla-Signature"))) return res.status(401).json({ error: "bad_signature" });
  res.json({ ok: true }); // answer fast, then do the work

  const event = JSON.parse(req.body.toString("utf8"));
  if (event.event === "order.created") saveOrder(event.merchant, event.data);
  if (event.event === "app.store.authorize") {
    backfillOrders(event.merchant, event.data.access_token)
      .then(() => console.log("Copied recent orders of store", event.merchant))
      .catch((err) => console.error("Backfill failed for store", event.merchant, err.message));
  }
  if (event.event === "app.uninstalled") forgetStore(event.merchant);
});

// ---------- 2. Reports: which store is asking comes from Salla, never from the URL ----------

// The dashboard sends the same report token for each report on the page. Remembering the
// answer for a minute saves a call to Salla per report, and the reports stay fast.
const tokenCache = new Map(); // token -> { storeId, until }

async function storeFromReportToken(req) {
  const token = (req.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return null;

  const hit = tokenCache.get(token);
  if (hit && hit.until > Date.now()) return hit.storeId;

  const r = await fetch("https://api.salla.dev/exchange-authority/v1/introspect", {
    method: "POST",
    headers: { "Content-Type": "application/json", "S-Source": process.env.SALLA_APP_ID },
    // subject says what kind of token this is; S-Source above is your App ID.
    body: JSON.stringify({ token, subject: "report-builder" }),
  });
  if (!r.ok) return null;
  const { data } = await r.json();
  if (String(data?.app_id) !== String(process.env.SALLA_APP_ID)) return null;

  tokenCache.set(token, { storeId: data.store_id, until: Date.now() + 60_000 }); // stay under the 2 second budget
  return data.store_id;
}

// Allow cross-origin reads: the Portal preview fails without these headers.
app.use("/reports", (req, res, next) => {
  res.set({
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Authorization",
    "Access-Control-Allow-Methods": "GET",
  });
  if (req.method === "OPTIONS") return res.status(204).end();
  next();
});

// Each report is one GET route. Its URL is what you enter for the report in the Partners Portal.
function reportRoute(path, build) {
  app.get(path, async (req, res) => {
    const storeId = await storeFromReportToken(req);
    if (!storeId) return res.status(401).json({ error: "unauthorized" });
    res.json({ data: build(storeId) }); // the report reads everything under "data"
  });
}

reportRoute("/reports/summary", summary);
reportRoute("/reports/calendar", calendar);
reportRoute("/reports/order-sizes", orderSizes);

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`Sales Reports is running on http://localhost:${port}`));
