// Welcome Points: the server side. New customers get 100 loyalty points when they sign up.
//
// How it works:
//   1. On install (app.store.authorize) this server makes a random secret for the store and saves
//      it in the app's hidden "sync_secret" setting, through the Merchant API.
//   2. An App Function on customer.created (its code is on the tutorial page) reads that secret
//      from context.settings and sends the new customer to /salla/customers with it.
//   3. This server checks the secret, records the customer once, and answers is_new, so the
//      function gives the welcome points only the first time.
//
// Needs .env: SALLA_APP_ID and SALLA_WEBHOOK_SECRET (Partners Portal > your app).
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import Database from "better-sqlite3";

const app = express();
const db = new Database("welcome-points.db");
db.exec(`
CREATE TABLE IF NOT EXISTS sync_secrets (merchant_id INTEGER PRIMARY KEY, secret TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS accounts (
  merchant_id INTEGER NOT NULL, customer_id INTEGER NOT NULL,
  name TEXT, points INTEGER NOT NULL, marketing_ok INTEGER, created_at TEXT NOT NULL,
  PRIMARY KEY (merchant_id, customer_id)
)`);
// The points every new customer gets. The App Function adds them to Salla's own loyalty program.
const WELCOME_POINTS = 100;

// 1. Give every store its own secret, saved in the app's hidden "sync_secret" setting.
async function ensureSyncSecret(merchantId, accessToken) {
  let row = db.prepare("SELECT secret FROM sync_secrets WHERE merchant_id = ?").get(merchantId);
  if (!row) {
    row = { secret: crypto.randomBytes(32).toString("hex") };
    db.prepare("INSERT INTO sync_secrets (merchant_id, secret) VALUES (?, ?)").run(merchantId, row.secret);
  }
  const url = `https://api.salla.dev/admin/v2/apps/${process.env.SALLA_APP_ID}/settings`;
  const headers = { Authorization: `Bearer ${accessToken}`, Accept: "application/json", "Content-Type": "application/json" };

  // Updating app settings replaces every value, so read them first and send them all back.
  const current = await fetch(url, { headers }).then((r) => (r.ok ? r.json() : null));
  const settings = { ...(current?.data?.settings || {}), sync_secret: row.secret };
  const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(settings) });
}

// HMAC-SHA256 of the raw body with your webhook secret, sent in X-Salla-Signature.
function fromSalla(raw, signature) {
  const expected = crypto.createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET).update(raw).digest("hex");
  const a = Buffer.from(expected), b = Buffer.from(signature || "");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

app.post("/webhooks/salla", express.raw({ type: "*/*" }), (req, res) => {
  if (!fromSalla(req.body, req.get("X-Salla-Signature"))) return res.status(401).end();
  res.status(200).end();
  const event = JSON.parse(req.body.toString("utf8"));
  if (event.event === "app.store.authorize") {
    ensureSyncSecret(event.merchant, event.data.access_token).catch((err) => console.error("secret failed", err.message));
  }
});

// 2. Receive new customers from the App Function. It sends the store's secret as a Bearer token.
app.post("/salla/customers", express.json(), (req, res) => {
  const data = req.body || {};
  const row = db.prepare("SELECT secret FROM sync_secrets WHERE merchant_id = ?").get(Number(data.merchant_id));
  const got = String(req.get("Authorization") || "").replace(/^Bearer /, "");
  // Compare in constant time, so the secret can't be guessed one character at a time
  if (!row || got.length !== row.secret.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(row.secret))) {
    return res.status(401).end();
  }

  // Safe to run twice: the customer ID is the key, and the welcome points are given once.
  const c = data.customer;
  const inserted = db.prepare(`INSERT INTO accounts (merchant_id, customer_id, name, points, marketing_ok, created_at)
    VALUES (?, ?, ?, ?, ?, datetime('now')) ON CONFLICT(merchant_id, customer_id) DO NOTHING`)
    .run(data.merchant_id, c.id, [c.first_name, c.last_name].filter(Boolean).join(" "), WELCOME_POINTS, c.marketing_ok ? 1 : 0);
  // is_new tells the function whether to give the welcome points, so they're never given twice
  res.json({ ok: true, is_new: inserted.changes === 1, points: WELCOME_POINTS });
});

app.listen(3000, () => console.log("Welcome points server on 3000"));
