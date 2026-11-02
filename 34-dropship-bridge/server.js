// Dropship Bridge: a store that sells from several suppliers. Each new order is split by supplier into
// purchase orders; each supplier gets a link to their own page (supplier.html) to accept, report a
// problem or add the tracking number, and the tracking goes straight back to the Salla order.
//
// Files: server.js (webhooks, routes), db.js, bridge.js (splitting orders and the supplier steps),
// salla.js (Merchant API), app.html (the merchant's dashboard page), supplier.html (the supplier's page).
// Needs .env: PUBLIC_URL (your server's address, for the supplier links), SALLA_APP_ID, SALLA_CLIENT_ID,
// SALLA_CLIENT_SECRET, SALLA_WEBHOOK_SECRET; optional PORT.
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import db from "./db.js";
import { sallaApi } from "./salla.js";
import { splitOrder, cancelOrder, poByToken, supplierView, accept, reportProblem, markShipped, recordShipment } from "./bridge.js";

for (const key of ["SALLA_APP_ID", "SALLA_CLIENT_ID", "SALLA_CLIENT_SECRET", "SALLA_WEBHOOK_SECRET", "PUBLIC_URL"]) {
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
  if (db.prepare("INSERT OR IGNORE INTO deliveries (hash) VALUES (?)").run(hash).changes === 0) return null;
  const m = evt.merchant;
  if (evt.event === "app.store.authorize") {
    const { access_token, refresh_token, expires } = evt.data;
    db.prepare(`INSERT INTO stores (merchant_id, access_token, refresh_token, expires_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (merchant_id) DO UPDATE SET access_token = excluded.access_token,
        refresh_token = excluded.refresh_token, expires_at = excluded.expires_at`)
      .run(m, access_token, refresh_token, expires * 1000);
    return async () => {
      const { data } = await sallaApi(m, "/store/info"); // the name for the supplier's page, the email as a fallback for shipments
      // A shipping app gets its own shipping company in every store that installs it. Supplier shipments go under it.
      const { data: companies } = await sallaApi(m, "/shipping/companies");
      const own = companies.find((c) => String(c.app_id) === String(process.env.SALLA_APP_ID));
      db.prepare("UPDATE stores SET store_name = ?, store_email = ?, courier_id = ? WHERE merchant_id = ?")
        .run(String(data.name || ""), String(data.email || ""), own?.id ?? null, m);
    };
  }
  if (evt.event === "order.created") splitOrder(m, evt.data);
  if (evt.event === "order.cancelled") cancelOrder(m, evt.data.id);
  if (evt.event === "app.uninstalled") {
    for (const table of ["purchase_orders", "supplier_products", "suppliers", "stores"]) db.prepare(`DELETE FROM ${table} WHERE merchant_id = ?`).run(m);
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

function statusFor(m) {
  return {
    courier_id: db.prepare("SELECT courier_id FROM stores WHERE merchant_id = ?").get(m).courier_id,
    suppliers: db.prepare("SELECT * FROM suppliers WHERE merchant_id = ? ORDER BY name").all(m),
    products: db.prepare("SELECT * FROM supplier_products WHERE merchant_id = ? ORDER BY name").all(m),
    orders: db.prepare(`SELECT p.*, s.name AS supplier_name, s.phone AS supplier_phone FROM purchase_orders p
      JOIN suppliers s ON s.id = p.supplier_id WHERE p.merchant_id = ?
      ORDER BY p.status IN ('shipped', 'cancelled'), p.id DESC LIMIT 100`).all(m)
      .map((p) => ({ ...p, lines: JSON.parse(p.lines), ship_to: JSON.parse(p.ship_to), salla_ship: undefined, link: `${process.env.PUBLIC_URL}/po/${p.token}`, token: undefined })),
  };
}

merchant.get("/status", (req, res) => res.json(statusFor(req.merchantId)));

merchant.post("/suppliers", (req, res) => {
  const name = String(req.body?.name || "").trim().slice(0, 60);
  const phone = String(req.body?.phone || "").replace(/[^\d+]/g, "").slice(0, 16);
  if (name.length < 2) return res.status(422).json({ error: "bad_values" });
  db.prepare("INSERT INTO suppliers (merchant_id, name, phone) VALUES (?, ?, ?)").run(req.merchantId, name, phone);
  res.json(statusFor(req.merchantId));
});

merchant.get("/products", async (req, res, next) => {
  try {
    const q = String(req.query.q || "").slice(0, 60);
    const { data } = await sallaApi(req.merchantId, `/products?per_page=20&keyword=${encodeURIComponent(q)}`);
    res.json(data.map((p) => ({ id: p.id, name: p.name, price: Number(p.price?.amount) || 0, image: p.main_image || p.images?.[0]?.url || "" })));
  } catch (err) { next(err); }
});

merchant.post("/products", async (req, res, next) => {
  try {
    const m = req.merchantId;
    const productId = Number(req.body?.product_id), supplierId = Number(req.body?.supplier_id), cost = Number(req.body?.cost ?? 0);
    const supplier = db.prepare("SELECT 1 FROM suppliers WHERE id = ? AND merchant_id = ?").get(supplierId, m); // only this store's suppliers
    if (!(productId > 0) || !supplier || !(cost >= 0 && cost < 1e6)) return res.status(422).json({ error: "bad_values" });
    const { data: p } = await sallaApi(m, `/products/${productId}`);
    db.prepare(`INSERT INTO supplier_products (merchant_id, product_id, supplier_id, name, image, cost) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (merchant_id, product_id) DO UPDATE SET supplier_id = excluded.supplier_id, name = excluded.name, image = excluded.image, cost = excluded.cost`)
      .run(m, productId, supplierId, String(p.name || ""), String(p.main_image || p.images?.[0]?.url || ""), cost);
    res.json(statusFor(m));
  } catch (err) { next(err); }
});

merchant.delete("/products/:id", (req, res) => {
  db.prepare("DELETE FROM supplier_products WHERE merchant_id = ? AND product_id = ?").run(req.merchantId, Number(req.params.id));
  res.json(statusFor(req.merchantId));
});

merchant.post("/orders/:id/retry", async (req, res) => {
  const po = db.prepare("SELECT id FROM purchase_orders WHERE id = ? AND merchant_id = ? AND status = 'shipped'").get(Number(req.params.id), req.merchantId);
  if (!po) return res.status(404).json({ error: "not_found" });
  await recordShipment(po.id);
  res.json(statusFor(req.merchantId));
});

app.use("/api/merchant", merchant);

// ---------- 3. The supplier: a private link, no account ----------

app.get("/po/:token", (req, res) => {
  res.set({ "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" }); // the link is the key: don't leak it
  res.sendFile(new URL("./supplier.html", import.meta.url).pathname);
});

const supplierApi = express.Router({ mergeParams: true }); // req.params.token comes from the mount path
supplierApi.use(express.json(), (req, res, next) => {
  req.po = poByToken(req.params.token);
  if (!req.po) return res.status(404).json({ error: "not_found" });
  next();
});
supplierApi.get("/", (req, res) => res.json(supplierView(req.po)));
supplierApi.post("/accept", (req, res) => { accept(req.po); res.json(supplierView(poByToken(req.params.token))); });
supplierApi.post("/problem", (req, res) => {
  if (!reportProblem(req.po, req.body?.note)) return res.status(422).json({ error: "bad_note" });
  res.json(supplierView(poByToken(req.params.token)));
});
supplierApi.post("/shipped", async (req, res) => {
  const result = markShipped(req.po, req.body || {});
  if (result.error) return res.status(422).json(result);
  res.json(supplierView(poByToken(req.params.token)));
  recordShipment(req.po.id).catch((err) => console.error("shipment", req.po.id, err.message)); // the supplier doesn't wait for Salla
});
app.use("/api/po/:token", supplierApi);

app.get("/app", (req, res) => {
  // Only the Salla dashboard (s.salla.sa) may show this page in a frame; other sites can't embed it.
  res.setHeader("Content-Security-Policy", "frame-ancestors https://s.salla.sa");
  res.sendFile(new URL("./app.html", import.meta.url).pathname);
});

app.use((err, req, res, next) => {
  console.error(err.message);
  res.status(err.status === 409 ? 409 : 502).json({ error: err.status === 409 ? "not_connected" : "salla_unavailable" });
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`Dropship Bridge is running on http://localhost:${port}`));
