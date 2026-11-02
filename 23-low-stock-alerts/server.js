// Low-Stock Alerts: warns merchants inside their Salla dashboard before products sell out.
//
// How it works:
//   1. Salla sends webhooks here: the store's access token on install, the merchant's
//      threshold when they save the app settings, and product.quantity.low as a nudge.
//   2. checkStore() reads every product's stock from the Merchant API and keeps the ones
//      at or below the threshold in the low_stock table.
//   3. An hourly job re-checks every store, so the list stays right even without events.
//   4. The dashboard page (app.html) asks /api/low-stock for the list. Every call proves
//      which store it is with the embedded token, checked by Salla.
//
// Needs .env: SALLA_APP_ID and SALLA_WEBHOOK_SECRET, both from your app in the Partners Portal.
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import Database from "better-sqlite3";
import cron from "node-cron";

const app = express();
const db = new Database("low-stock.db");
db.exec(`
-- stores: one row per installed store, with its tokens and when it was last checked
CREATE TABLE IF NOT EXISTS stores (
  merchant_id INTEGER PRIMARY KEY,
  access_token TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  checked_at TEXT
);
CREATE TABLE IF NOT EXISTS settings (merchant_id INTEGER PRIMARY KEY, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS low_stock (
  merchant_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  sku_id INTEGER NOT NULL,
  name TEXT,
  variant TEXT,
  image TEXT,
  quantity INTEGER,
  PRIMARY KEY (merchant_id, product_id, sku_id)
)`);

// Save one low item. The same product and size updates in place instead of adding a row.
const upsertLow = db.prepare(`
  INSERT INTO low_stock (merchant_id, product_id, sku_id, name, variant, image, quantity)
  VALUES (@merchant_id, @product_id, @sku_id, @name, @variant, @image, @quantity)
  ON CONFLICT(merchant_id, product_id, sku_id) DO UPDATE SET
    name = excluded.name, variant = excluded.variant, image = excluded.image, quantity = excluded.quantity`);

// The merchant's "stock_threshold" setting, saved from the app.settings.updated webhook.
// Until they save the settings once, the default is 5, the same as the form's default.
function thresholdFor(merchantId) {
  const row = db.prepare("SELECT json FROM settings WHERE merchant_id = ?").get(merchantId);
  const n = Number(row ? JSON.parse(row.json).stock_threshold : 5);
  return Number.isFinite(n) ? n : 5;
}

// Access tokens last 14 days. A long-running app should refresh them: see "Keep Access Tokens Fresh".
const getToken = (merchantId) => db.prepare("SELECT access_token FROM stores WHERE merchant_id = ?").get(merchantId)?.access_token;

// 1. Webhooks: verify the signature on the raw body, answer fast, then do the work.
// Salla signs each webhook with HMAC-SHA256 of the raw body, using your webhook secret,
// and sends it in the X-Salla-Signature header. Compare in constant time, so the check
// doesn't leak how many characters matched.
function fromSalla(raw, signature) {
  const expected = crypto.createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET).update(raw).digest("hex");
  const a = Buffer.from(expected), b = Buffer.from(signature || "");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// express.raw keeps the exact bytes: the signature is over the body as sent, so it must
// be checked before any JSON parsing. Answer 200 right away; Salla retries slow answers.
app.post("/webhooks/salla", express.raw({ type: "*/*" }), (req, res) => {
  if (!fromSalla(req.body, req.get("X-Salla-Signature"))) return res.status(401).end();
  res.status(200).end();

  const event = JSON.parse(req.body.toString("utf8"));
  const merchant = event.merchant;

  // Easy Mode: Salla sends the store's tokens in this event when the merchant installs
  // or reauthorizes the app. expires is in seconds, stored here in milliseconds.
  if (event.event === "app.store.authorize") {
    const { access_token, refresh_token, expires } = event.data;
    db.prepare(`INSERT INTO stores (merchant_id, access_token, refresh_token, expires_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(merchant_id) DO UPDATE SET access_token = excluded.access_token,
        refresh_token = excluded.refresh_token, expires_at = excluded.expires_at`)
      .run(merchant, access_token, refresh_token, expires * 1000);
    checkSoon(merchant); // fill the list right away
  }

  // Sent whenever the merchant saves the app's settings form. data.settings holds every value.
  if (event.event === "app.settings.updated") {
    db.prepare(`INSERT INTO settings (merchant_id, json) VALUES (?, ?)
      ON CONFLICT(merchant_id) DO UPDATE SET json = excluded.json`).run(merchant, JSON.stringify(event.data.settings));
    checkSoon(merchant); // the threshold changed, so rebuild the list
  }

  if (event.event === "product.quantity.low") {
    // A signal, not data: the event can arrive late with the quantity at delivery time,
    // so re-read the real stock against the merchant's threshold.
    checkSoon(merchant);
  }

  // Delete everything kept for the store: the merchant removed the app.
  if (event.event === "app.uninstalled") {
    for (const table of ["stores", "settings", "low_stock"]) {
      db.prepare(`DELETE FROM ${table} WHERE merchant_id = ?`).run(merchant);
    }
  }
});

// 2. Check one store against the merchant's threshold.
async function checkStore(merchantId) {
  const token = getToken(merchantId);
  if (!token) return;
  const limit = thresholdFor(merchantId);
  const found = [];
  let page = 1, totalPages = 1;

  // /products/quantities lists every product and size with its stock, 60 per page.
  // Keep reading pages until the last one.
  do {
    const res = await fetch(`https://api.salla.dev/admin/v2/products/quantities?page=${page}&per_page=60`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
    if (res.status === 429) { // rate limited: wait and retry the same page
      const wait = Number(res.headers.get("Retry-After") || 5);
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    if (!res.ok) throw new Error(`Store ${merchantId}: ${res.status}`);
    const body = await res.json();

    for (const item of body.data) {
      if (item.unlimited_quantity) continue; // never runs out (Salla reports these as quantity 0)
      if (item.quantity <= limit) found.push(item);
    }
    totalPages = body.pagination?.totalPages ?? 1;
    page++;
  } while (page <= totalPages);

  // Replace the store's list in one transaction, so the page never sees it half-written.
  db.transaction(() => {
    db.prepare("DELETE FROM low_stock WHERE merchant_id = ?").run(merchantId);
    for (const i of found) {
      upsertLow.run({
        merchant_id: merchantId, product_id: i.id, sku_id: i.sku_id ?? 0,
        name: i.name, variant: i.variant || null, image: i.image || null, quantity: i.quantity,
      });
    }
    db.prepare("UPDATE stores SET checked_at = datetime('now') WHERE merchant_id = ?").run(merchantId);
  })();
}

// Check a few seconds later instead of inside the webhook: the webhook has already answered,
// and Salla may still be saving the change that triggered it.
const checkSoon = (merchantId) =>
  setTimeout(() => checkStore(merchantId).catch((err) => console.error("check failed", merchantId, err.message)), 3000);

// 3. Every hour, check every store, one at a time.
cron.schedule("0 * * * *", async () => {
  for (const { merchant_id } of db.prepare("SELECT merchant_id FROM stores").all()) {
    try { await checkStore(merchant_id); }
    catch (err) { console.error("check failed", merchant_id, err.message); }
  }
});

// 4. The dashboard page and its API, behind the dashboard token check.
// The page gets a short-lived token from the Embedded SDK and sends it with every call.
// Salla's introspect endpoint says which store it belongs to. S-Source is your App ID.
// Never trust a store id sent by the page itself.
async function verifyDashboardToken(token) {
  const check = await fetch("https://api.salla.dev/exchange-authority/v1/introspect", {
    method: "POST",
    headers: { "Content-Type": "application/json", "S-Source": process.env.SALLA_APP_ID },
    body: JSON.stringify({ token }),
  });
  if (!check.ok) return null;
  return (await check.json()).data?.merchant_id ?? null;
}

function lowStockFor(merchantId) {
  return {
    threshold: thresholdFor(merchantId),
    checkedAt: db.prepare("SELECT checked_at FROM stores WHERE merchant_id = ?").get(merchantId)?.checked_at ?? null,
    items: db.prepare("SELECT product_id, name, variant, image, quantity FROM low_stock WHERE merchant_id = ? ORDER BY quantity ASC, name")
      .all(merchantId),
  };
}

app.post("/api/low-stock", express.json(), async (req, res) => {
  const merchantId = await verifyDashboardToken(req.body.token);
  if (!merchantId) return res.status(401).end();
  if (req.body.refresh) await checkStore(merchantId);
  res.json(lowStockFor(merchantId));
});

// The page may only be shown inside the Salla dashboard (s.salla.sa), not framed by other sites.
app.use("/app", (req, res, next) => {
  res.setHeader("Content-Security-Policy", "frame-ancestors https://s.salla.sa");
  next();
});
app.get("/app", (req, res) => res.sendFile(new URL("./app.html", import.meta.url).pathname));

app.listen(3000, (err) => {
  if (err) throw err;
  console.log("Low-stock alerts running on port 3000");
});
