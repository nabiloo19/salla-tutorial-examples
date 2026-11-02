// Recent Sales Popup: the server side.
//
// How it works:
//   1. Salla sends an order.created webhook for every new order. We keep a small, privacy-safe
//      copy of it: the customer's first name and city, and the first product they bought.
//   2. order.cancelled removes that sale again, so a cancelled order never shows as a sale.
//   3. The snippet on the store (snippet.js) asks /api/recent-sales/:storeId for the latest
//      sales and shows them one by one in a small popup.
//
// Needs .env: SALLA_WEBHOOK_SECRET (Partners Portal > your app > Webhooks).
// Optional: RECENT_HOURS (default 48), DB_FILE, PORT.
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import Database from "better-sqlite3";

if (!process.env.SALLA_WEBHOOK_SECRET) throw new Error("Missing SALLA_WEBHOOK_SECRET in .env");

const HOURS = Number(process.env.RECENT_HOURS) || 48; // older sales are not "recent"

// ---------- 1. One table: the latest sale of each order ----------

const db = new Database(process.env.DB_FILE || "sales.db");
// WAL lets the webhook write while the API reads, without locking each other.
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS sales (
  store_id     INTEGER NOT NULL,
  order_id     INTEGER NOT NULL,
  first_name   TEXT NOT NULL,
  city         TEXT NOT NULL,
  female       INTEGER NOT NULL,
  product_id   INTEGER NOT NULL,
  product_name TEXT NOT NULL,
  product_url  TEXT NOT NULL,
  image        TEXT NOT NULL,
  sold_at      INTEGER NOT NULL,
  PRIMARY KEY (store_id, order_id)
)`);

// INSERT OR IGNORE: Salla may deliver the same webhook twice; the second copy is skipped.
const saveSale = db.prepare(`INSERT OR IGNORE INTO sales VALUES
  (@store_id, @order_id, @first_name, @city, @female, @product_id, @product_name, @product_url, @image, @sold_at)`);

// Only a first name, a city and a gender (for the right Arabic verb) ever leave your server:
// never a full name, a phone number or an email.
function saleFrom(storeId, order) {
  // The first real product in the order. Orders with only a service or gift card have none.
  const item = (order.items || []).find((i) => i.product?.id);
  if (!item) return null;
  return {
    store_id: storeId,
    order_id: order.id,
    first_name: String(order.customer?.first_name || "").trim().split(/\s+/)[0].slice(0, 20),
    city: String(order.customer?.city || "").trim().slice(0, 30),
    female: order.customer?.gender === "female" ? 1 : 0, // Arabic says اشترت for a woman, اشترى for a man
    product_id: item.product.id,
    product_name: String(item.product.name || item.name || "").slice(0, 80),
    product_url: String(item.product.url || ""),
    image: String(item.product.thumbnail || item.product_thumbnail || ""),
    sold_at: Date.now(),
  };
}

const app = express();

// ---------- 2. Salla tells us about new orders ----------

app.post("/webhooks/salla", express.raw({ type: "*/*" }), (req, res) => {
  // The signature proves the request came from Salla and wasn't changed on the way.
  const expected = crypto.createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET).update(req.body).digest("hex");
  const received = String(req.get("X-Salla-Signature") || "");
  if (received.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(received), Buffer.from(expected))) {
    return res.status(401).json({ error: "bad_signature" });
  }

  // event.merchant is the store id; event.data is the order (or the app, for app events).
  const event = JSON.parse(req.body.toString("utf8"));
  if (event.event === "order.created") {
    const sale = saleFrom(event.merchant, event.data);
    if (sale) saveSale.run(sale);
  }
  if (event.event === "order.cancelled") {
    db.prepare("DELETE FROM sales WHERE store_id = ? AND order_id = ?").run(event.merchant, event.data.id);
  }
  if (event.event === "app.uninstalled") {
    db.prepare("DELETE FROM sales WHERE store_id = ?").run(event.merchant);
  }
  res.json({ ok: true });
});

// ---------- 3. The snippet asks for the latest sales ----------

// The 10 newest sales within RECENT_HOURS. On a product page, that product's own sales come
// first: (product_id = ?) is 1 for a match, so DESC puts matches on top.
const latest = db.prepare(`SELECT first_name, city, female, product_id, product_name, product_url, image, sold_at
  FROM sales WHERE store_id = ? AND sold_at > ?
  ORDER BY (product_id = ?) DESC, sold_at DESC LIMIT 10`);

// Public on purpose: the store's visitors call it. It only returns what the popup shows.
app.get("/api/recent-sales/:storeId", (req, res) => {
  res.set("Access-Control-Allow-Origin", "*"); // the snippet runs on the store's own domain
  const since = Date.now() - HOURS * 3600_000;
  const rows = latest.all(Number(req.params.storeId), since, Number(req.query.product) || 0);
  res.json({
    sales: rows.map((r) => ({
      name: r.first_name,
      city: r.city,
      female: r.female === 1,
      product: { id: r.product_id, name: r.product_name, url: r.product_url, image: r.image },
      minutes_ago: Math.max(1, Math.round((Date.now() - r.sold_at) / 60000)),
    })),
  });
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`Recent Sales is running on http://localhost:${port}`));
