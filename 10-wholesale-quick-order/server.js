// Wholesale Quick Order: wholesale customers order many products and sizes from one table on the
// store, with a running total and one "Add all to cart" button. Only customers in the merchant's
// wholesale customer group see it, and the merchant sets a minimum order (amount or pieces).
//
// How it works: right after install, an onboarding step asks the merchant for the wholesale group
// and the minimum; its App Function (functions/wholesale.ts) checks them and saves them here.
// The store snippet (snippet.js) asks this server whether the logged-in customer is wholesale and
// for the product table (catalog.js builds it from the Merchant API).
//
// Files: server.js (webhooks, routes), db.js, salla.js (Merchant API with token refresh), catalog.js,
// snippet.js, functions/wholesale.ts, test-step.ts (runs the step function locally).
// Needs .env: SALLA_APP_ID, SALLA_CLIENT_ID, SALLA_CLIENT_SECRET, SALLA_WEBHOOK_SECRET; optional PORT, DB_FILE.
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import * as db from "./db.js";
import { writeFunctionSecret, verifyCustomer, customerGroups, listProducts } from "./salla.js";
import { toRows } from "./catalog.js";

for (const key of ["SALLA_APP_ID", "SALLA_CLIENT_ID", "SALLA_CLIENT_SECRET", "SALLA_WEBHOOK_SECRET"]) {
  if (!process.env[key]) throw new Error(`Missing ${key} in .env`);
}

const app = express();
const sameSecret = (a, b) => {
  const x = Buffer.from(String(a || "")), y = Buffer.from(String(b || ""));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// ---------- 1. Webhooks: save the store's tokens and give it its own secret ----------

// Salla posts every event to this one URL (your app's Webhook URL in the Partners Portal).
// express.raw keeps the exact bytes, because the signature is over the body as sent.
app.post("/webhooks/salla", express.raw({ type: "*/*" }), async (req, res) => {
  const expected = crypto.createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET).update(req.body).digest("hex");
  if (!sameSecret(expected, req.get("X-Salla-Signature"))) return res.status(401).json({ error: "bad_signature" });
  res.json({ ok: true });

  const event = JSON.parse(req.body.toString("utf8"));
  // Easy Mode: Salla sends the store's access and refresh tokens in this event when the
  // merchant installs or reauthorizes the app. expires is in seconds.
  if (event.event === "app.store.authorize") {
    const { access_token, refresh_token, expires } = event.data;
    const store = db.saveStore(event.merchant, { access_token, refresh_token, expires_at: expires * 1000 }, crypto.randomBytes(32).toString("hex"));
    try {
      await writeFunctionSecret(event.merchant, store.function_secret); // the App Function reads it from context.settings
      console.log("Store", event.merchant, "connected");
    } catch (err) {
      console.error("Could not write the function secret for store", event.merchant, err.message);
    }
  }
  // The merchant removed the app: delete what we kept for the store.
  if (event.event === "app.uninstalled") {
    db.forgetStore(event.merchant);
    console.log("Store", event.merchant, "removed");
  }
});

// ---------- 2. The onboarding step's App Function saves the rule here ----------

app.post("/onboarding/wholesale", express.json(), (req, res) => {
  const b = req.body || {};
  const store = db.getStore(Number(b.merchant_id));
  const token = String(req.get("Authorization") || "").replace(/^Bearer /, "");
  if (!store || !sameSecret(token, store.function_secret)) return res.status(401).json({ error: "unauthorized" });

  // Check again: anything that reaches this URL must be clean, not only what the function sends.
  const groupId = Number(b.group_id);
  const value = Number(b.minimum_value);
  const max = b.minimum_type === "quantity" ? 100000 : 1000000;
  if (!Number.isInteger(groupId) || groupId <= 0) return res.status(422).json({ error: "bad_group" });
  if (!["amount", "quantity"].includes(b.minimum_type)) return res.status(422).json({ error: "bad_minimum_type" });
  if (!(value >= 1 && value <= max) || (b.minimum_type === "quantity" && !Number.isInteger(value))) {
    return res.status(422).json({ error: "bad_minimum_value" });
  }

  db.saveRule(store.merchant_id, {
    group_id: groupId,
    group_name: String(b.group_name || "").slice(0, 100),
    minimum_type: b.minimum_type,
    minimum_value: Math.round(value * 100) / 100,
  });
  console.log("Store", store.merchant_id, "wholesale rule saved");
  res.json({ ok: true }); // always a body: the function reads an empty reply as a failure
});

// ---------- 3. The store side: only wholesale customers get the table ----------

// The snippet runs on the store's domain, so these routes answer cross-origin calls.
app.use("/api/store", (req, res, next) => {
  res.set({ "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "POST" });
  if (req.method === "OPTIONS") return res.status(204).end();
  next();
}, express.json());

// Is this logged-in customer in the store's wholesale group? The customer comes from Salla, never from the browser.
async function wholesaleCustomer(storeId, token) {
  const rule = db.getRule(storeId);
  if (!rule || !db.getStore(storeId)) return null;
  const customer = await verifyCustomer(storeId, token);
  if (!customer) return null;
  const groups = await customerGroups(storeId, customer.id);
  return groups.includes(rule.group_id) ? rule : null;
}

app.post("/api/store/:storeId/access", async (req, res, next) => {
  try {
    const rule = await wholesaleCustomer(Number(req.params.storeId), req.body?.token);
    res.json({ allowed: Boolean(rule) });
  } catch (err) {
    next(err);
  }
});

const catalogCache = new Map(); // storeId -> { rows, until }

app.post("/api/store/:storeId/catalog", async (req, res, next) => {
  try {
    const storeId = Number(req.params.storeId);
    const rule = await wholesaleCustomer(storeId, req.body?.token);
    if (!rule) return res.status(403).json({ allowed: false });

    let cached = catalogCache.get(storeId);
    if (!cached || cached.until < Date.now()) {
      cached = { rows: toRows(await listProducts(storeId)), until: Date.now() + 5 * 60_000 };
      catalogCache.set(storeId, cached);
    }
    res.json({
      allowed: true,
      minimum: { type: rule.minimum_type, value: rule.minimum_value },
      products: cached.rows,
    });
  } catch (err) {
    next(err);
  }
});

app.use((err, req, res, next) => {
  console.error(err.message);
  res.status(err.status || 500).json({ error: "server_error" });
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`Wholesale Quick Order is running on http://localhost:${port}`));
