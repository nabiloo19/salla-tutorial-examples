// Rentals: merchants rent out products by the day. On the product page the customer picks the days
// and books; the merchant tracks what's out, late and returned inside the Salla dashboard.
// The lesson is keeping feature access in sync with billing: the merchant's plan (and add-ons)
// decide how many products they can rent out and which features they get.
//
// Files: server.js (webhooks, routes), db.js, billing.js (plans, add-ons and what each allows,
// from Salla's subscription events), rentals.js (days, holds and bookings), salla.js (Merchant API),
// app.html (dashboard page), snippet.js (the date picker on the product page),
// send-test-event.mjs (sends add-on and cancel events while you test).
// Needs .env: SALLA_APP_ID, SALLA_CLIENT_ID, SALLA_CLIENT_SECRET, SALLA_WEBHOOK_SECRET; optional PORT.
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import db from "./db.js";
import { sallaApi } from "./salla.js";
import { STATUS_FOR, applyBillingEvent, entitlements, isUsable, canUse, itemLimit, reconcile } from "./billing.js";
import { today, fullDays, rentableItem, holdDates, confirmFromOrder, cancelOrder, markReturned } from "./rentals.js";

for (const key of ["SALLA_APP_ID", "SALLA_CLIENT_ID", "SALLA_CLIENT_SECRET", "SALLA_WEBHOOK_SECRET"]) {
  if (!process.env[key]) throw new Error(`Missing ${key} in .env`);
}

const app = express();

// ---------- 1. Webhooks: verify, de-duplicate, store ----------

// Salla signs every webhook: HMAC-SHA256 of the raw body with your webhook secret, sent in
// X-Salla-Signature. Compared in constant time, so the check doesn't leak how much matched.
function fromSalla(raw, signature) {
  const expected = crypto.createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET).update(raw).digest("hex");
  const a = Buffer.from(expected), b = Buffer.from(signature || "");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function forgetMerchant(merchantId) {
  for (const table of ["stores", "subscriptions", "drift", "rental_items", "bookings"]) {
    db.prepare(`DELETE FROM ${table} WHERE merchant_id = ?`).run(merchantId);
  }
}

const handleDelivery = db.transaction((hash, evt) => {
  // Salla retries a failed delivery with the same body. Seen it before? Nothing to do.
  if (db.prepare("INSERT OR IGNORE INTO deliveries (hash) VALUES (?)").run(hash).changes === 0) return;

  if (evt.event === "app.store.authorize") {
    const { access_token, refresh_token, expires } = evt.data;
    db.prepare(`INSERT INTO stores (merchant_id, access_token, refresh_token, expires_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (merchant_id) DO UPDATE SET access_token = excluded.access_token,
        refresh_token = excluded.refresh_token, expires_at = excluded.expires_at`)
      .run(evt.merchant, access_token, refresh_token, expires * 1000);
  }
  if (STATUS_FOR[evt.event]) applyBillingEvent(evt);
  if (evt.event === "order.created") confirmFromOrder(evt.merchant, evt.data);
  if (evt.event === "order.cancelled") cancelOrder(evt.merchant, evt.data.id);
  if (evt.event === "app.uninstalled") forgetMerchant(evt.merchant);
});

// Salla posts every event to this one URL (your app's Webhook URL in the Partners Portal).
// express.raw keeps the exact bytes, because the signature is over the body as sent.
app.post("/webhooks/salla", express.raw({ type: "*/*" }), (req, res) => {
  if (!fromSalla(req.body, req.get("X-Salla-Signature"))) return res.status(401).json({ error: "bad_signature" });
  const evt = JSON.parse(req.body.toString("utf8"));
  const hash = crypto.createHash("sha256").update(req.body).digest("hex");
  try {
    handleDelivery(hash, evt); // one transaction: stored and marked as seen, or neither
    res.json({ ok: true });
  } catch (err) {
    console.error("webhook failed", evt.event, err.message);
    res.status(500).json({ error: "failed" }); // Salla will retry, and the retry is not treated as a duplicate
  }
});

// Every 6 hours, one store at a time. Run it by hand after any outage too.
setInterval(async () => {
  for (const { merchant_id } of db.prepare("SELECT merchant_id FROM stores").all()) {
    try { await reconcile(merchant_id); }
    catch (err) { console.error("reconcile failed", merchant_id, err.message); }
  }
}, 6 * 60 * 60 * 1000);

// ---------- 2. The merchant's page: the store comes from Salla's answer, never the browser ----------

async function merchantFrom(req) {
  const token = String(req.get("Authorization") || "").replace(/^Bearer /, "");
  if (!token) return null;
  const check = await fetch("https://api.salla.dev/exchange-authority/v1/introspect", {
    method: "POST",
    headers: { "Content-Type": "application/json", "S-Source": process.env.SALLA_APP_ID },
    body: JSON.stringify({ token }),
  }).catch(() => null);
  if (!check?.ok) return null;
  return (await check.json()).data?.merchant_id ?? null;
}

const merchant = express.Router();
merchant.use(express.json(), async (req, res, next) => {
  req.merchantId = await merchantFrom(req);
  if (!req.merchantId) return res.status(401).json({ error: "unauthorized" });
  if (!db.prepare("SELECT 1 FROM stores WHERE merchant_id = ?").get(req.merchantId)) return res.status(409).json({ error: "not_connected" });
  next();
});

function statusFor(merchantId) {
  const { items, features } = entitlements(merchantId);
  const limit = itemLimit(merchantId);
  return {
    features: [...features],
    limit: Number.isFinite(limit) ? limit : null,
    billing: items.map((i) => ({ type: i.item_type, slug: i.item_slug, status: i.status, end_date: i.end_date, usable: isUsable(i) })),
    synced_at: db.prepare("SELECT synced_at FROM stores WHERE merchant_id = ?").get(merchantId)?.synced_at ?? null,
    drift: db.prepare("SELECT direction, item, found_at FROM drift WHERE merchant_id = ? ORDER BY rowid DESC LIMIT 5").all(merchantId),
    items: db.prepare("SELECT * FROM rental_items WHERE merchant_id = ? ORDER BY rowid").all(merchantId)
      .map((i) => ({ ...i, rentable: Boolean(rentableItem(merchantId, i.product_id)) })),
    bookings: db.prepare(`SELECT b.*, i.name, i.image FROM bookings b LEFT JOIN rental_items i
        ON i.merchant_id = b.merchant_id AND i.product_id = b.product_id
      WHERE b.merchant_id = ? AND b.status IN ('confirmed', 'returned') ORDER BY b.status = 'returned', b.start_date LIMIT 200`).all(merchantId),
    today: today(),
  };
}

merchant.get("/status", (req, res) => res.json(statusFor(req.merchantId)));

merchant.post("/sync", async (req, res, next) => {
  try { await reconcile(req.merchantId); res.json(statusFor(req.merchantId)); }
  catch (err) {
    // Salla answered but would not list this store's subscriptions: nothing changes, say so plainly.
    if (err.status === 404) return res.status(409).json({ error: "not_checked" });
    next(err);
  }
});

merchant.get("/products", async (req, res, next) => {
  try {
    const q = String(req.query.q || "").slice(0, 60);
    const { data } = await sallaApi(req.merchantId, `/products?per_page=20&keyword=${encodeURIComponent(q)}`);
    res.json(data.map((p) => ({ id: p.id, name: p.name, price: Number(p.price?.amount) || 0, image: p.main_image || p.images?.[0]?.url || "" })));
  } catch (err) { next(err); }
});

merchant.post("/items", async (req, res, next) => {
  try {
    const m = req.merchantId;
    if (!canUse(m, "rentals")) return res.status(402).json({ error: "no_plan" });
    const productId = Number(req.body?.product_id);
    const units = Math.floor(Number(req.body?.units));
    const minDays = Math.floor(Number(req.body?.min_days) || 1);
    if (!(productId > 0) || !(units >= 1 && units <= 100) || !(minDays >= 1 && minDays <= 30)) return res.status(422).json({ error: "bad_values" });

    const exists = db.prepare("SELECT 1 FROM rental_items WHERE merchant_id = ? AND product_id = ?").get(m, productId);
    const count = db.prepare("SELECT COUNT(*) AS n FROM rental_items WHERE merchant_id = ?").get(m).n;
    if (!exists && count >= itemLimit(m)) return res.status(403).json({ error: "limit_reached", limit: itemLimit(m) });

    // Deposits and late fees belong to the "deposits" add-on: without it they're saved empty.
    const deposits = canUse(m, "deposits");
    const depositProduct = deposits ? Number(req.body?.deposit_product_id) || null : null;
    const lateFee = deposits ? Math.max(0, Number(req.body?.late_fee) || 0) : 0;
    if (!deposits && (req.body?.deposit_product_id || Number(req.body?.late_fee) > 0)) return res.status(403).json({ error: "needs_deposits_addon" });

    const { data: p } = await sallaApi(m, `/products/${productId}`); // name, price and photo come from Salla
    db.prepare(`INSERT INTO rental_items (merchant_id, product_id, name, image, price, units, min_days, deposit_product_id, late_fee)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (merchant_id, product_id) DO UPDATE SET name = excluded.name, image = excluded.image, price = excluded.price,
        units = excluded.units, min_days = excluded.min_days, deposit_product_id = excluded.deposit_product_id, late_fee = excluded.late_fee`)
      .run(m, productId, String(p.name || ""), String(p.main_image || p.images?.[0]?.url || ""), Number(p.price?.amount) || 0,
        units, minDays, depositProduct, lateFee);
    res.json(statusFor(m));
  } catch (err) { next(err); }
});

merchant.delete("/items/:productId", (req, res) => {
  db.prepare("DELETE FROM rental_items WHERE merchant_id = ? AND product_id = ?").run(req.merchantId, Number(req.params.productId));
  res.json(statusFor(req.merchantId));
});

merchant.post("/bookings/:code/return", (req, res) => {
  const result = markReturned(req.merchantId, String(req.params.code));
  if (!result) return res.status(404).json({ error: "not_found" });
  res.json({ ...result, status: statusFor(req.merchantId) });
});

app.use("/api/merchant", merchant);

// ---------- 3. The store: the date picker on the product page ----------

app.use("/api/store", (req, res, next) => {
  res.set({ "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "GET, POST" });
  if (req.method === "OPTIONS") return res.status(204).end();
  next();
}, express.json());

app.get("/api/store/:storeId/items/:productId", (req, res) => {
  const storeId = Number(req.params.storeId);
  const item = rentableItem(storeId, Number(req.params.productId));
  if (!item) return res.json({ rentable: false });
  res.json({
    rentable: true, price: item.price, min_days: item.min_days, today: today(), full_days: fullDays(storeId, item),
    deposit: canUse(storeId, "deposits") && item.deposit_product_id ? true : false,
  });
});

// Holds tie up dates for 30 minutes, so nobody may grab a whole calendar: 10 holds per address per 10 minutes.
// Only holds that were made count, so a customer trying a few dates isn't blocked.
const recentHolds = new Map();
app.post("/api/store/:storeId/holds", (req, res) => {
  const now = Date.now();
  const mine = (recentHolds.get(req.ip) || []).filter((t) => now - t < 600_000);
  if (mine.length >= 10) return res.status(429).json({ error: "too_many" });

  const { product_id, start, end } = req.body || {};
  const result = holdDates(Number(req.params.storeId), Number(product_id), String(start), String(end));
  if (result.error) return res.status(result.status).json(result);
  recentHolds.set(req.ip, [...mine, now]);
  res.status(201).json(result);
});

app.get("/app", (req, res) => {
  // Only the Salla dashboard (s.salla.sa) may show this page in a frame; other sites can't embed it.
  res.setHeader("Content-Security-Policy", "frame-ancestors https://s.salla.sa");
  res.sendFile(new URL("./app.html", import.meta.url).pathname);
});

app.use((err, req, res, next) => {
  console.error(err.message);
  res.status(err.status || 500).json({ error: err.status === 409 ? "not_connected" : "salla_unavailable" });
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`Rentals is running on http://localhost:${port}`));
