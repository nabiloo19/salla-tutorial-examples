// Hello Merchant: a small Salla app on your own server. Opened in the Salla dashboard, it greets the
// store by name and shows today's orders count, today's sales and today's latest five orders.
//
// How it works:
//   1. Install: Salla sends the store's access token to /webhooks/salla (Easy Mode), and we keep it.
//   2. The merchant opens the app: Salla loads /app (app.html) inside its dashboard.
//   3. The page sends its embedded token to /api/today. We ask Salla which store it belongs to,
//      then read today's orders from the Merchant API with that store's access token.
//
// Needs .env: SALLA_APP_ID and SALLA_WEBHOOK_SECRET (Partners Portal > your app); PORT is optional.
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

const app = express();
const db = new Database("tokens.db");
db.exec(`CREATE TABLE IF NOT EXISTS stores (
  merchant_id INTEGER PRIMARY KEY,
  access_token TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  expires_at INTEGER NOT NULL
)`);

// 1. Webhooks. Salla signs each one: an HMAC-SHA256 of the raw body with your webhook secret.
function isFromSalla(rawBody, signature) {
  if (!Buffer.isBuffer(rawBody)) return false; // empty request
  const expected = crypto
    .createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET)
    .update(rawBody)
    .digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature || "");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Salla posts every event to this one URL (your app's Webhook URL in the Partners Portal).
// express.raw keeps the exact bytes, because the signature is over the body as sent.
app.post("/webhooks/salla", express.raw({ type: "*/*" }), (req, res) => {
  if (!isFromSalla(req.body, req.get("X-Salla-Signature"))) {
    return res.status(401).end();
  }
  res.status(200).end(); // answer fast, then do the work

  const event = JSON.parse(req.body.toString("utf8"));

  // Easy Mode: Salla sends the store's access and refresh tokens in this event when the
  // merchant installs or reauthorizes the app. expires is in seconds.
  if (event.event === "app.store.authorize") {
    const { access_token, refresh_token, expires } = event.data;
    db.prepare(
      `INSERT INTO stores (merchant_id, access_token, refresh_token, expires_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(merchant_id) DO UPDATE SET
         access_token = excluded.access_token,
         refresh_token = excluded.refresh_token,
         expires_at = excluded.expires_at`
    ).run(event.merchant, access_token, refresh_token, expires * 1000);
    console.log(`Saved tokens for store ${event.merchant}`);
  }

  // The merchant removed the app: delete what we kept for the store.
  if (event.event === "app.uninstalled") {
    db.prepare("DELETE FROM stores WHERE merchant_id = ?").run(event.merchant);
    console.log(`Removed store ${event.merchant}`);
  }
});

// 2. The dashboard sends a short-lived token. Only Salla can tell us which store it belongs to.
async function verifyDashboardToken(token) {
  if (!token) return null;
  const check = await fetch("https://api.salla.dev/exchange-authority/v1/introspect", {
    method: "POST",
    headers: { "Content-Type": "application/json", "S-Source": process.env.SALLA_APP_ID },
    body: JSON.stringify({ token }),
  });
  if (!check.ok) return null;
  const body = await check.json(); // { success, data: { merchant_id, user_id, exp } }
  return body.success ? body.data?.merchant_id ?? null : null;
}

// 3. Merchant API calls, made with the store's saved access token.
// Access tokens expire (see `expires`). To renew them, read "Keep Access Tokens Fresh".
// One GET call to Salla's Merchant API for a store, with its access token.
async function salla(accessToken, path) {
  const res = await fetch(`https://api.salla.dev/admin/v2${path}`, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`${path} answered ${res.status}`);
  return res.json();
}

// Salla gives order times in Riyadh time, so "today" means today in Riyadh.
const dayIn = (date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(date); // 2026-10-18
const NOT_A_SALE = ["canceled", "payment_failed", "restored", "restoring"];

async function todayAtAGlance(accessToken) {
  const today = dayIn(new Date());
  const yesterday = dayIn(new Date(Date.now() - 24 * 60 * 60 * 1000));

  const store = await salla(accessToken, "/store/info");

  // Ask from yesterday so no early-morning order is missed, then keep only today's.
  const orders = [];
  let page = 1;
  let totalPages = 1;
  do {
    const body = await salla(accessToken, `/orders?from_date=${yesterday}&per_page=30&page=${page}`);
    orders.push(...body.data);
    totalPages = body.pagination?.totalPages ?? 1;
    page++;
  } while (page <= totalPages);

  const todays = orders
    .filter((o) => !o.draft && o.date?.date?.startsWith(today))
    .sort((a, b) => b.date.date.localeCompare(a.date.date)); // newest first
  const sales = todays.filter((o) => !NOT_A_SALE.includes(o.status?.slug));

  return {
    storeName: store.data.name,
    currency: store.data.currency,
    ordersCount: todays.length,
    salesTotal: sales.reduce((sum, o) => sum + Number(o.total?.amount || 0), 0),
    latest: todays.slice(0, 5).map((o) => ({
      number: o.reference_id,
      customer: o.customer?.first_name || "", // first name only: the page needs no more
      total: Number(o.total?.amount || 0),
      currency: o.total?.currency || store.data.currency,
      placedAt: o.date.date.slice(0, 19).replace(" ", "T") + "+03:00", // Riyadh time
      status: o.status?.customized?.name || o.status?.name || "",
      statusSlug: o.status?.slug || "",
    })),
  };
}

app.post("/api/today", express.json(), async (req, res) => {
  const merchantId = await verifyDashboardToken(req.body?.token);
  if (!merchantId) return res.status(401).json({ error: "invalid_token" });

  const store = db.prepare("SELECT access_token FROM stores WHERE merchant_id = ?").get(merchantId);
  if (!store) return res.status(404).json({ error: "not_installed" });

  try {
    res.json(await todayAtAGlance(store.access_token));
  } catch (err) {
    console.error(`Store ${merchantId}:`, err.message);
    res.status(502).json({ error: "salla_api" });
  }
});

// 4. The page itself. Let only the Salla dashboard show it in an iframe.
app.get("/app", (req, res) => {
  // Only the Salla dashboard (s.salla.sa) may show this page in a frame; other sites can't embed it.
  res.setHeader("Content-Security-Policy", "frame-ancestors https://s.salla.sa");
  res.sendFile(fileURLToPath(new URL("./app.html", import.meta.url)));
});

const port = process.env.PORT || 3000;
app.listen(port, (err) => {
  if (err) throw err; // for example, the port is already in use
  console.log(`Today at a Glance is running on port ${port}`);
});
