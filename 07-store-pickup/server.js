// Store Pickup: lets a merchant offer store pickup, configured in the app's settings form. The form
// uses every core field type; settings.js turns Salla's raw values into one clean, typed config.
//
// How it works: each time the merchant saves the form, Salla sends app.settings.updated with every
// value; we normalize and keep it. The dashboard page asks /api/pickup for the config and whether
// pickup is open right now.
//
// Needs .env: SALLA_APP_ID and SALLA_WEBHOOK_SECRET (Partners Portal > your app); PORT is optional.
// settings-form.json is the form itself: paste it into App Settings in the Partners Portal.
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { normalizeSettings, pickupStatus, settingsChecks } from "./settings.js";

const app = express();
const db = new Database("pickup.db");
db.exec(`CREATE TABLE IF NOT EXISTS stores (
  merchant_id INTEGER PRIMARY KEY,
  access_token TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  expires_at INTEGER NOT NULL
)`);
db.exec(`CREATE TABLE IF NOT EXISTS settings (
  merchant_id INTEGER PRIMARY KEY,
  raw TEXT NOT NULL,
  updated_at TEXT NOT NULL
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

  // Easy Mode: the store's tokens arrive here on install and on every app update.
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

  // Sent when the merchant activates the app and every time they save the form.
  // Save what Salla sent. normalizeSettings cleans it each time it is read.
  if (event.event === "app.settings.updated") {
    db.prepare(
      `INSERT INTO settings (merchant_id, raw, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(merchant_id) DO UPDATE SET raw = excluded.raw, updated_at = excluded.updated_at`
    ).run(event.merchant, JSON.stringify(event.data.settings || {}), new Date().toISOString());
    console.log(`Saved pickup settings for store ${event.merchant}`);
  }

  // The merchant removed the app: delete what we kept for the store.
  if (event.event === "app.uninstalled") {
    db.prepare("DELETE FROM stores WHERE merchant_id = ?").run(event.merchant);
    db.prepare("DELETE FROM settings WHERE merchant_id = ?").run(event.merchant);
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

// 3. The page asks for the store's pickup config: clean, checked, and without secrets.
app.post("/api/pickup", express.json(), async (req, res) => {
  const merchantId = await verifyDashboardToken(req.body?.token);
  if (!merchantId) return res.status(401).json({ error: "invalid_token" });

  const store = db.prepare("SELECT merchant_id FROM stores WHERE merchant_id = ?").get(merchantId);
  const saved = db.prepare("SELECT raw, updated_at FROM settings WHERE merchant_id = ?").get(merchantId);
  if (!store && !saved) return res.status(404).json({ error: "not_installed" });

  const config = normalizeSettings(saved ? JSON.parse(saved.raw) : {});
  const { staff_pin, ...publicConfig } = config; // the PIN is a secret: it never leaves the server

  res.json({
    saved: Boolean(saved),
    updated_at: saved?.updated_at ?? null,
    config: publicConfig,
    has_staff_pin: staff_pin !== "",
    status: pickupStatus(config),
    checks: settingsChecks(config),
  });
});

// Let only the Salla dashboard show the page in an iframe.
app.get("/app", (req, res) => {
  // Only the Salla dashboard (s.salla.sa) may show this page in a frame; other sites can't embed it.
  res.setHeader("Content-Security-Policy", "frame-ancestors https://s.salla.sa");
  res.sendFile(fileURLToPath(new URL("./app.html", import.meta.url)));
});

const port = process.env.PORT || 3000;
app.listen(port, (err) => {
  if (err) throw err; // for example, the port is already in use
  console.log(`Store Pickup is running on port ${port}`);
});
