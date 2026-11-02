// Delivery Tracker: a three-step onboarding that runs right after a merchant installs the app.
//   Step 1 "connectaccount" (required): the merchant's account email and API key, checked and stored encrypted.
//   Step 2 "businessdetails" (required): business type and daily orders.
//   Step 3 "notifications" (optional): where to send updates.
// Each step has an App Function (functions/*.ts) that checks the fields and posts them here.
//
// How a function proves which store it's for: on install this server makes a random secret for the
// store and writes it into the app's hidden "function_secret" setting. The functions read it from
// context.settings and send it as a Bearer token; this server checks it before saving anything.
//
// Files: server.js (webhooks, step routes), db.js (tables), salla.js (Merchant API, writing the secret).
// Needs .env: SALLA_APP_ID, SALLA_CLIENT_ID, SALLA_CLIENT_SECRET, SALLA_WEBHOOK_SECRET and
// ENCRYPTION_KEY (64 hex characters, for example from: openssl rand -hex 32).
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import db from "./db.js";
import { writeFunctionSecret } from "./salla.js";

for (const key of ["SALLA_APP_ID", "SALLA_CLIENT_ID", "SALLA_CLIENT_SECRET", "SALLA_WEBHOOK_SECRET", "ENCRYPTION_KEY"]) {
  if (!process.env[key]) throw new Error(`Missing ${key} in .env`);
}
const ENCRYPTION_KEY = Buffer.from(process.env.ENCRYPTION_KEY, "hex");
if (ENCRYPTION_KEY.length !== 32) throw new Error("ENCRYPTION_KEY must be 64 hex characters");

const app = express();
// Compares two secrets in constant time, so they can't be guessed one character at a time.
const sameSecret = (a, b) => {
  const x = Buffer.from(String(a || "")), y = Buffer.from(String(b || ""));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// ---------- 1. Webhooks: save the store's tokens and give it its own secret ----------

app.post("/webhooks/salla", express.raw({ type: "*/*" }), async (req, res) => {
  const expected = crypto.createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET).update(req.body).digest("hex");
  if (!sameSecret(expected, req.get("X-Salla-Signature"))) return res.status(401).json({ error: "bad_signature" });
  res.json({ ok: true }); // answer fast, then do the work

  const event = JSON.parse(req.body.toString("utf8"));
  if (event.event === "app.store.authorize") {
    const { access_token, refresh_token, expires } = event.data;
    // A reinstall keeps the store's secret, so a function already holding it keeps working.
    db.prepare(`INSERT INTO stores (merchant_id, access_token, refresh_token, expires_at, function_secret)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (merchant_id) DO UPDATE SET access_token = excluded.access_token,
        refresh_token = excluded.refresh_token, expires_at = excluded.expires_at`)
      .run(event.merchant, access_token, refresh_token, expires * 1000, crypto.randomBytes(32).toString("hex"));
    const { function_secret } = db.prepare("SELECT function_secret FROM stores WHERE merchant_id = ?").get(event.merchant);
    try {
      await writeFunctionSecret(event.merchant, function_secret);
      console.log("Store", event.merchant, "connected");
    } catch (err) {
      console.error("Could not write the function secret for store", event.merchant, err.message);
    }
  }
  if (event.event === "app.uninstalled") {
    db.prepare("DELETE FROM stores WHERE merchant_id = ?").run(event.merchant);
    db.prepare("DELETE FROM onboarding WHERE merchant_id = ?").run(event.merchant);
    console.log("Store", event.merchant, "removed");
  }
});

// ---------- 2. The steps' App Functions save here ----------

// Stands in for your own service: does this email and key belong to a real account?
// Replace it with a call to your API. Here, keys look like "dt_" and at least 20 characters.
async function verifyAccount(email, apiKey) {
  return apiKey.startsWith("dt_") && apiKey.length >= 20;
}

// The key is stored encrypted: a copy of your database alone gives nobody the merchant's key.
function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", ENCRYPTION_KEY, iv);
  const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString("base64")).join(".");
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BUSINESS_TYPES = ["retail", "food", "services"];

app.post("/onboarding/:step", express.json(), async (req, res) => {
  // Only the store's own function knows its secret, so nobody can save steps for another store.
  const merchantId = Number(req.body?.merchant);
  const store = db.prepare("SELECT * FROM stores WHERE merchant_id = ?").get(merchantId);
  const token = String(req.get("Authorization") || "").replace(/^Bearer /, "");
  if (!store || !sameSecret(token, store.function_secret)) return res.status(401).json({ error: "unauthorized" });

  db.prepare("INSERT OR IGNORE INTO onboarding (merchant_id) VALUES (?)").run(merchantId);
  const b = req.body;

  // Check again here: anything that reaches this URL must be clean, not only what the functions send.
  if (req.params.step === "connectaccount") {
    const email = String(b.email || "").trim();
    const apiKey = String(b.api_key || "").trim();
    if (!EMAIL.test(email) || apiKey.length < 20 || apiKey.length > 200) return res.status(422).json({ error: "bad_values" });
    if (!(await verifyAccount(email, apiKey))) return res.status(422).json({ error: "key_not_accepted" });
    db.prepare("UPDATE onboarding SET account_email = ?, api_key_encrypted = ?, connected_at = datetime('now') WHERE merchant_id = ?")
      .run(email, encrypt(apiKey), merchantId);
  } else if (req.params.step === "businessdetails") {
    const orders = Number(b.daily_orders);
    if (!BUSINESS_TYPES.includes(b.business_type) || !Number.isInteger(orders) || orders < 1 || orders > 100000) {
      return res.status(422).json({ error: "bad_values" });
    }
    db.prepare("UPDATE onboarding SET business_json = ? WHERE merchant_id = ?")
      .run(JSON.stringify({ business_type: b.business_type, daily_orders: orders }), merchantId);
  } else if (req.params.step === "notifications") {
    const email = b.notify_email ? String(b.notify_email).trim() : null;
    if (email && !EMAIL.test(email)) return res.status(422).json({ error: "bad_values" });
    db.prepare("UPDATE onboarding SET notifications_json = ? WHERE merchant_id = ?")
      .run(JSON.stringify({ notify_email: email, daily_summary: b.daily_summary === true }), merchantId);
  } else {
    return res.status(404).json({ error: "unknown_step" });
  }

  console.log("Store", merchantId, "saved", req.params.step, "->", onboardingStatus(merchantId));
  res.json({ saved: true }); // always a body: an App Function reads an empty reply as a failure
});

// ---------- 3. Who finished ----------

// "Installed" and "onboarded" are two different facts. The two required steps decide the second.
export function onboardingStatus(merchantId) {
  const row = db.prepare("SELECT * FROM onboarding WHERE merchant_id = ?").get(merchantId);
  if (!row?.connected_at) return "needs_account";
  if (!row.business_json) return "needs_business_details";
  return "ready";
}

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`Delivery Tracker is running on http://localhost:${port}`));
