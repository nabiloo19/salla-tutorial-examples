// Raffle Drop: "order before Thursday and enter the draw". Every order in the raffle's dates is an
// entry; the merchant draws a winner in the dashboard, with a fair random number, and every draw is recorded.
// The lesson is a monthly quota per plan: the merchant's plan decides how many draws a month.
//
// Files: server.js (webhooks, routes), db.js, billing.js (plans and quotas from Salla's billing
// events), raffle.js (entries and the provably fair draw), app.html (dashboard), snippet.js (the
// raffle banner on the store).
// Needs .env: SALLA_APP_ID, SALLA_WEBHOOK_SECRET; optional PORT.
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import db from "./db.js";
import { isBillingEvent, applyBillingEvent, quota } from "./billing.js";
import { createRaffle, closeRaffle, enterOrder, voidOrder, drawWinner, publicRaffle } from "./raffle.js";

for (const key of ["SALLA_APP_ID", "SALLA_WEBHOOK_SECRET"]) {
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

const handleDelivery = db.transaction((hash, evt) => {
  // Salla retries a failed delivery with the same body. Seen it before? Nothing to do.
  if (db.prepare("INSERT OR IGNORE INTO deliveries (hash) VALUES (?)").run(hash).changes === 0) return;

  if (evt.event === "app.store.authorize") db.prepare("INSERT OR IGNORE INTO stores (merchant_id) VALUES (?)").run(evt.merchant);
  if (isBillingEvent(evt.event)) applyBillingEvent(evt);
  if (evt.event === "order.created") enterOrder(evt.merchant, evt.data);
  if (evt.event === "order.cancelled" || evt.event === "order.refunded") voidOrder(evt.merchant, evt.data.id);
  if (evt.event === "app.uninstalled") {
    for (const table of ["stores", "plans", "raffles", "entries", "draws"]) db.prepare(`DELETE FROM ${table} WHERE merchant_id = ?`).run(evt.merchant);
  }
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
  next();
});

function statusFor(merchantId) {
  const raffle = db.prepare("SELECT * FROM raffles WHERE merchant_id = ? AND status != 'closed' ORDER BY id DESC LIMIT 1").get(merchantId) ?? null;
  return {
    quota: quota(merchantId),
    raffle,
    entries: raffle ? db.prepare(`SELECT order_id, order_number, first_name, last_name, mobile, chances, void FROM entries
      WHERE raffle_id = ? ORDER BY rowid DESC LIMIT 100`).all(raffle.id) : [],
    totals: raffle ? db.prepare("SELECT COUNT(*) AS orders, COALESCE(SUM(chances), 0) AS chances FROM entries WHERE raffle_id = ? AND void = 0").get(raffle.id) : null,
    draws: db.prepare(`SELECT d.raffle_id, d.order_id, d.ticket, d.total_chances, d.drawn_at, r.title, r.prize,
        e.order_number, e.first_name, e.last_name, e.mobile, e.void
      FROM draws d JOIN raffles r ON r.id = d.raffle_id LEFT JOIN entries e ON e.raffle_id = d.raffle_id AND e.order_id = d.order_id
      WHERE d.merchant_id = ? ORDER BY d.id DESC LIMIT 20`).all(merchantId),
  };
}

merchant.get("/status", (req, res) => res.json(statusFor(req.merchantId)));

merchant.post("/raffles", (req, res) => {
  const result = createRaffle(req.merchantId, req.body || {});
  if (result.error) return res.status(result.status).json(result);
  res.status(201).json(statusFor(req.merchantId));
});

merchant.post("/raffles/:id/draw", (req, res) => {
  const result = drawWinner(req.merchantId, Number(req.params.id));
  if (result.error) return res.status(result.status).json(result);
  res.json({ winner: result.winner, ticket: result.ticket, total: result.total, status: statusFor(req.merchantId) });
});

merchant.post("/raffles/:id/close", (req, res) => {
  if (!closeRaffle(req.merchantId, Number(req.params.id))) return res.status(404).json({ error: "not_found" });
  res.json(statusFor(req.merchantId));
});

app.use("/api/merchant", merchant);

// ---------- 3. The store's banner: public, read-only, no personal data ----------

app.get("/api/store/:storeId/raffle", (req, res) => {
  res.set({ "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=60" });
  const storeId = Number(req.params.storeId);
  // A store whose plan has ended shows no banner: the raffle is a paid feature.
  if (!quota(storeId).plan) return res.json({ active: false });
  res.json(publicRaffle(storeId));
});

app.get("/app", (req, res) => {
  // Only the Salla dashboard (s.salla.sa) may show this page in a frame; other sites can't embed it.
  res.setHeader("Content-Security-Policy", "frame-ancestors https://s.salla.sa");
  res.sendFile(new URL("./app.html", import.meta.url).pathname);
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`Raffle Drop is running on http://localhost:${port}`));
