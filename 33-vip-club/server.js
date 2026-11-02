// VIP Club: a paid monthly membership for a store's customers. Members pay a small amount every month
// and get perks on every order (a member discount, plus free shipping if the merchant turns it on);
// the merchant gets income they can count on. Charges run through Salla Recurring Payments.
//
// Files: server.js (webhooks, routes), db.js, club.js (joining, monthly charges, perks and
// cancellation), salla.js (Merchant API), app.html (dashboard), snippet.js (the join box on the store).
// Needs .env: SALLA_APP_ID, SALLA_CLIENT_ID, SALLA_CLIENT_SECRET, SALLA_WEBHOOK_SECRET; optional PORT.
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import db from "./db.js";
import { sallaApi } from "./salla.js";
import { enableRecurring, saveClub, memberJoined, chargeSucceeded, chargeFailed, memberCancelled, cancelMembership, daily, publicClub } from "./club.js";

for (const key of ["SALLA_APP_ID", "SALLA_CLIENT_ID", "SALLA_CLIENT_SECRET", "SALLA_WEBHOOK_SECRET"]) {
  if (!process.env[key]) throw new Error(`Missing ${key} in .env`);
}

const app = express();

// ---------- 1. Webhooks: verify, de-duplicate, store; calls to Salla run after the answer ----------

// Salla signs every webhook: HMAC-SHA256 of the raw body with your webhook secret, sent in
// X-Salla-Signature. Compared in constant time, so the check doesn't leak how much matched.
function fromSalla(raw, signature) {
  const expected = crypto.createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET).update(raw).digest("hex");
  const a = Buffer.from(expected), b = Buffer.from(signature || "");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Returns work that needs the Merchant API, to run after Salla has its 200.
const handleDelivery = db.transaction((hash, evt) => {
  // Salla retries a failed delivery with the same body. Seen it before? Nothing to do.
  if (db.prepare("INSERT OR IGNORE INTO deliveries (hash) VALUES (?)").run(hash).changes === 0) return null;
  const m = evt.merchant;
  switch (evt.event) {
    case "app.store.authorize": {
      const { access_token, refresh_token, expires } = evt.data;
      db.prepare(`INSERT INTO stores (merchant_id, access_token, refresh_token, expires_at) VALUES (?, ?, ?, ?)
        ON CONFLICT (merchant_id) DO UPDATE SET access_token = excluded.access_token,
          refresh_token = excluded.refresh_token, expires_at = excluded.expires_at`)
        .run(m, access_token, refresh_token, expires * 1000);
      return () => enableRecurring(m);
    }
    case "subscription.created": return () => memberJoined(m, evt.data);
    case "subscription.charge.succeeded": chargeSucceeded(m, evt.data); return null;
    case "subscription.charge.failed": chargeFailed(m, evt.data); return null;
    case "subscription.cancelled": memberCancelled(m, evt.data); return null;
    case "app.uninstalled":
      for (const table of ["charges", "members", "clubs", "stores"]) db.prepare(`DELETE FROM ${table} WHERE merchant_id = ?`).run(m);
      return null;
  }
  return null;
});

// Salla posts every event to this one URL (your app's Webhook URL in the Partners Portal).
// express.raw keeps the exact bytes, because the signature is over the body as sent.
app.post("/webhooks/salla", express.raw({ type: "*/*" }), (req, res) => {
  if (!fromSalla(req.body, req.get("X-Salla-Signature"))) return res.status(401).json({ error: "bad_signature" });
  const evt = JSON.parse(req.body.toString("utf8"));
  const hash = crypto.createHash("sha256").update(req.body).digest("hex");
  let later;
  try {
    later = handleDelivery(hash, evt);
  } catch (err) {
    console.error("webhook failed", evt.event, err.message);
    return res.status(500).json({ error: "failed" }); // Salla will retry
  }
  res.json({ ok: true });
  later?.().catch((err) => console.error(evt.event, evt.merchant, err.message));
});

// Once at start, then every 6 hours: renew who is due, remove who is done. Safe to run any number of times.
const runDaily = () => daily().catch((err) => console.error("daily", err.message));
setTimeout(runDaily, 5_000);
setInterval(runDaily, 6 * 60 * 60 * 1000);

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
  const members = db.prepare(`SELECT m.*, (SELECT status FROM charges c WHERE c.subscription_id = m.subscription_id ORDER BY rowid DESC LIMIT 1) AS last_charge
    FROM members m WHERE merchant_id = ? ORDER BY status = 'ended', valid_till`).all(merchantId);
  const paying = members.filter((m) => m.status === "active");
  return {
    recurring_on: Boolean(db.prepare("SELECT recurring_on FROM stores WHERE merchant_id = ?").get(merchantId)?.recurring_on),
    club: db.prepare("SELECT * FROM clubs WHERE merchant_id = ?").get(merchantId) ?? null,
    members,
    monthly: paying.reduce((sum, m) => sum + (Number(m.amount) || 0), 0),
  };
}

merchant.get("/status", (req, res) => res.json(statusFor(req.merchantId)));

merchant.get("/products", async (req, res, next) => {
  try {
    const q = String(req.query.q || "").slice(0, 60);
    const { data } = await sallaApi(req.merchantId, `/products?per_page=20&keyword=${encodeURIComponent(q)}`);
    res.json(data.map((p) => ({ id: p.id, name: p.name, price: Number(p.price?.amount) || 0, image: p.main_image || p.images?.[0]?.url || "" })));
  } catch (err) { next(err); }
});

merchant.post("/club", async (req, res, next) => {
  try {
    await saveClub(req.merchantId, req.body || {});
    res.json(statusFor(req.merchantId));
  } catch (err) { next(err); }
});

merchant.post("/recurring", async (req, res, next) => {
  try { await enableRecurring(req.merchantId); res.json(statusFor(req.merchantId)); } catch (err) { next(err); }
});

merchant.post("/members/:id/cancel", async (req, res, next) => {
  try {
    if (!(await cancelMembership(req.merchantId, Number(req.params.id)))) return res.status(404).json({ error: "not_found" });
    res.json(statusFor(req.merchantId));
  } catch (err) { next(err); }
});

app.use("/api/merchant", merchant);

// ---------- 3. The store: the offer, public and read-only ----------

app.get("/api/store/:storeId/club", (req, res) => {
  res.set({ "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=300" });
  res.json(publicClub(Number(req.params.storeId)));
});

app.get("/app", (req, res) => {
  // Only the Salla dashboard (s.salla.sa) may show this page in a frame; other sites can't embed it.
  res.setHeader("Content-Security-Policy", "frame-ancestors https://s.salla.sa");
  res.sendFile(new URL("./app.html", import.meta.url).pathname);
});

app.use((err, req, res, next) => {
  if (err.status === 422 && ["bad_values", "bad_code", "no_benefit"].includes(err.message)) return res.status(422).json({ error: err.message });
  console.error(err.message);
  res.status(err.status === 409 ? 409 : 502).json({ error: err.status === 409 ? "not_connected" : "salla_unavailable", detail: err.status === 422 ? err.message : undefined });
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`VIP Club is running on http://localhost:${port}`));
