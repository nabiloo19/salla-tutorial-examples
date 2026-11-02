// Name Printing: customers type a name for a mug, shirt or necklace on the product page and see it
// drawn live in the font and colour they pick; the merchant gets a print-ready job for each order.
// The lesson is unlocking a premium feature with an add-on: extra fonts and colours are a paid add-on
// the merchant buys inside the app.
//
// Files: server.js (webhooks, routes), db.js, billing.js (plan and add-on from Salla's billing
// events), print.js (fonts, colours and the print jobs), salla.js (Merchant API), app.html
// (dashboard, with the in-app add-on purchase), snippet.js (the live preview on the product page),
// send-test-event.mjs (sends add-on events while you test).
// Needs .env: SALLA_APP_ID, SALLA_CLIENT_ID, SALLA_CLIENT_SECRET, SALLA_WEBHOOK_SECRET; optional PORT.
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import db from "./db.js";
import { sallaApi } from "./salla.js";
import { isBillingEvent, applyBillingEvent, features } from "./billing.js";
import { FONTS, COLORS, stylesFor, cleanText, noteFor, captureOrder, cancelOrder } from "./print.js";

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
  if (isBillingEvent(evt.event)) applyBillingEvent(evt); // the add-on arrives here: item_type "addon", item_slug "fonts-colors"
  if (evt.event === "order.created") captureOrder(evt.merchant, evt.data);
  if (evt.event === "order.cancelled") cancelOrder(evt.merchant, evt.data.id);
  if (evt.event === "app.uninstalled") {
    for (const table of ["stores", "subscriptions", "print_products", "print_jobs"]) db.prepare(`DELETE FROM ${table} WHERE merchant_id = ?`).run(evt.merchant);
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
  if (!db.prepare("SELECT 1 FROM stores WHERE merchant_id = ?").get(req.merchantId)) return res.status(409).json({ error: "not_connected" });
  next();
});

function statusFor(merchantId) {
  const has = features(merchantId);
  return {
    features: [...has],
    // Every style, with whether this store has it: the page shows the locked ones as the reason to buy.
    fonts: FONTS.map((f) => ({ ...f, unlocked: Boolean(f.base || has.has("more_styles")) })),
    colors: COLORS.map((c) => ({ ...c, unlocked: Boolean(c.base || has.has("more_styles")) })),
    products: db.prepare("SELECT * FROM print_products WHERE merchant_id = ? ORDER BY rowid").all(merchantId),
    jobs: db.prepare(`SELECT j.*, p.name, p.image, p.x, p.y, p.size FROM print_jobs j
      LEFT JOIN print_products p ON p.merchant_id = j.merchant_id AND p.product_id = j.product_id
      WHERE j.merchant_id = ? AND j.status != 'cancelled' ORDER BY j.status = 'printed', j.id DESC LIMIT 100`).all(merchantId),
  };
}

merchant.get("/status", (req, res) => res.json(statusFor(req.merchantId)));

merchant.get("/products", async (req, res, next) => {
  try {
    const q = String(req.query.q || "").slice(0, 60);
    const { data } = await sallaApi(req.merchantId, `/products?per_page=20&keyword=${encodeURIComponent(q)}`);
    res.json(data.map((p) => ({ id: p.id, name: p.name, image: p.main_image || p.images?.[0]?.url || "" })));
  } catch (err) { next(err); }
});

const between = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi;

merchant.post("/products", async (req, res, next) => {
  try {
    const m = req.merchantId;
    if (!features(m).has("printing")) return res.status(402).json({ error: "no_plan" });
    const b = req.body || {};
    const productId = Number(b.product_id);
    const x = Number(b.x ?? 50), y = Number(b.y ?? 50), size = Number(b.size ?? 10), maxChars = Math.floor(Number(b.max_chars ?? 12));
    if (!(productId > 0) || !between(x, 5, 95) || !between(y, 5, 95) || !between(size, 3, 30) || !between(maxChars, 2, 30)) {
      return res.status(422).json({ error: "bad_values" });
    }
    const { data: p } = await sallaApi(m, `/products/${productId}`); // name and photo come from Salla
    const image = p.main_image || p.images?.[0]?.url || "";
    if (!image) return res.status(422).json({ error: "no_photo" });
    db.prepare(`INSERT INTO print_products (merchant_id, product_id, name, image, x, y, size, max_chars) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (merchant_id, product_id) DO UPDATE SET name = excluded.name, image = excluded.image,
        x = excluded.x, y = excluded.y, size = excluded.size, max_chars = excluded.max_chars`)
      .run(m, productId, String(p.name || ""), image, x, y, size, maxChars);
    res.json(statusFor(m));
  } catch (err) { next(err); }
});

merchant.delete("/products/:id", (req, res) => {
  db.prepare("DELETE FROM print_products WHERE merchant_id = ? AND product_id = ?").run(req.merchantId, Number(req.params.id));
  res.json(statusFor(req.merchantId));
});

merchant.post("/jobs/:id/printed", (req, res) => {
  const done = db.prepare("UPDATE print_jobs SET status = 'printed' WHERE id = ? AND merchant_id = ? AND status = 'new'").run(Number(req.params.id), req.merchantId).changes;
  if (!done) return res.status(404).json({ error: "not_found" });
  res.json(statusFor(req.merchantId));
});

app.use("/api/merchant", merchant);

// ---------- 3. The store: the preview and the cart note ----------

app.use("/api/store", (req, res, next) => {
  res.set({ "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "GET, POST" });
  if (req.method === "OPTIONS") return res.status(204).end();
  next();
}, express.json());

function printable(storeId, productId) {
  if (!features(storeId).has("printing")) return null; // the plan has ended: the product page goes back to normal
  return db.prepare("SELECT * FROM print_products WHERE merchant_id = ? AND product_id = ?").get(storeId, productId) ?? null;
}

app.get("/api/store/:storeId/products/:productId", (req, res) => {
  const storeId = Number(req.params.storeId);
  const p = printable(storeId, Number(req.params.productId));
  if (!p) return res.json({ enabled: false });
  const { fonts, colors } = stylesFor(storeId);
  res.json({ enabled: true, image: p.image, x: p.x, y: p.y, size: p.size, max_chars: p.max_chars, fonts, colors });
});

// The store asks our server for the note, so only a style this store has can be offered.
app.post("/api/store/:storeId/products/:productId/note", (req, res) => {
  const storeId = Number(req.params.storeId);
  const p = printable(storeId, Number(req.params.productId));
  if (!p) return res.status(404).json({ error: "not_printable" });
  const { fonts, colors } = stylesFor(storeId);
  const font = fonts.find((f) => f.key === req.body?.font);
  const color = colors.find((c) => c.key === req.body?.color);
  const text = cleanText(req.body?.text, p.max_chars);
  if (!text) return res.status(422).json({ error: "bad_text", max_chars: p.max_chars });
  if (!font || !color) return res.status(422).json({ error: "bad_style" });
  res.json({ notes: noteFor(text, font, color) });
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
app.listen(port, () => console.log(`Name Printing is running on http://localhost:${port}`));
