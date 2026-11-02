// Coupon Planner: a multi-page embedded app that helps a merchant plan coupons for the Saudi seasons
// (National Day, Founding Day, Ramadan, the Eids, White Friday, back to school).
//
// Pages: Overview, Coupons and Calendar, as tabs in the dashboard's own navigation (public/app.js).
// The coupons are real Salla coupons, created and deleted with the Merchant API.
//
// Needs .env: SALLA_APP_ID, SALLA_WEBHOOK_SECRET, SESSION_SECRET; PORT is optional.
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import Database from "better-sqlite3";
import { seasonByKey, today } from "./public/seasons.js";

const app = express();
const db = new Database("coupon-planner.db");
db.exec(`
CREATE TABLE IF NOT EXISTS stores (
  merchant_id INTEGER PRIMARY KEY,
  access_token TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS planned_coupons (
  coupon_id INTEGER PRIMARY KEY,
  merchant_id INTEGER NOT NULL,
  season TEXT NOT NULL,
  code TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  merchant_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  season TEXT NOT NULL,
  code TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (datetime('now'))
)`);

const log = (merchantId, action, season, code) =>
  db.prepare("INSERT INTO activity (merchant_id, action, season, code) VALUES (?, ?, ?, ?)")
    .run(merchantId, action, season, code);

// 1. Webhooks: check the signature on the raw body, answer fast, then do the work.
function fromSalla(raw, signature) {
  const expected = crypto.createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET).update(raw).digest("hex");
  const a = Buffer.from(expected), b = Buffer.from(signature || "");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Salla posts every event to this one URL (your app's Webhook URL in the Partners Portal).
// express.raw keeps the exact bytes, because the signature is over the body as sent.
app.post("/webhooks/salla", express.raw({ type: "*/*" }), (req, res) => {
  if (!fromSalla(req.body, req.get("X-Salla-Signature"))) return res.status(401).end();
  res.status(200).end();

  const event = JSON.parse(req.body.toString("utf8"));
  // Easy Mode: Salla sends the store's access and refresh tokens in this event when the
  // merchant installs or reauthorizes the app. expires is in seconds.
  if (event.event === "app.store.authorize") {
    const { access_token, refresh_token, expires } = event.data;
    db.prepare(`INSERT INTO stores (merchant_id, access_token, refresh_token, expires_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(merchant_id) DO UPDATE SET access_token = excluded.access_token,
        refresh_token = excluded.refresh_token, expires_at = excluded.expires_at`)
      .run(event.merchant, access_token, refresh_token, expires * 1000);
  }
  // The merchant removed the app: delete what we kept for the store.
  if (event.event === "app.uninstalled") {
    for (const table of ["stores", "planned_coupons", "activity"]) {
      db.prepare(`DELETE FROM ${table} WHERE merchant_id = ?`).run(event.merchant);
    }
  }
});

// 2. Call the Merchant API for one store. Access tokens last 14 days:
// a long-running app should refresh them, see "Keep Access Tokens Fresh".
// One Merchant API call for a store, with its access token.
async function salla(merchantId, method, path, body) {
  const { access_token } = db.prepare("SELECT access_token FROM stores WHERE merchant_id = ?").get(merchantId);
  const res = await fetch(`https://api.salla.dev/admin/v2${path}`, {
    method,
    headers: { Authorization: `Bearer ${access_token}`, Accept: "application/json", "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

// 3. Sessions: verify the dashboard token once, then give the page a short signed session.
const sign = (payload) => crypto.createHmac("sha256", process.env.SESSION_SECRET).update(payload).digest("base64url");

app.post("/api/session", express.json(), async (req, res) => {
  const check = await fetch("https://api.salla.dev/exchange-authority/v1/introspect", {
    method: "POST",
    headers: { "Content-Type": "application/json", "S-Source": process.env.SALLA_APP_ID },
    body: JSON.stringify({ token: req.body.token }),
  });
  if (!check.ok) return res.status(401).end();
  const merchantId = (await check.json()).data?.merchant_id;
  if (!merchantId) return res.status(401).end();
  if (!db.prepare("SELECT 1 FROM stores WHERE merchant_id = ?").get(merchantId)) {
    return res.status(409).json({ error: "not_connected" }); // the app.store.authorize webhook hasn't arrived
  }
  const payload = Buffer.from(JSON.stringify({ m: merchantId, exp: Date.now() + 60 * 60 * 1000 })).toString("base64url");
  res.json({ session: `${payload}.${sign(payload)}` });
});

function requireSession(req, res, next) {
  const [payload, signature] = (req.get("Authorization") || "").replace("Bearer ", "").split(".");
  const expected = Buffer.from(sign(payload || "")), given = Buffer.from(signature || "");
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return res.status(401).end();
  const { m, exp } = JSON.parse(Buffer.from(payload, "base64url").toString());
  if (Date.now() > exp) return res.status(401).end();
  req.merchantId = m; // the only store this request may touch
  next();
}

app.use("/api", express.json(), requireSession);

// 4. The planner API.
app.get("/api/coupons", async (req, res) => {
  const planned = db.prepare("SELECT * FROM planned_coupons WHERE merchant_id = ? ORDER BY created_at DESC").all(req.merchantId);
  const coupons = await Promise.all(planned.map(async (row) => {
    const { status, json } = await salla(req.merchantId, "GET", `/coupons/${row.coupon_id}`);
    // Deleted from the Coupons page in the dashboard: Salla still returns it, with status "deleted"
    if (status === 404 || json?.data?.status === "deleted") {
      db.prepare("DELETE FROM planned_coupons WHERE coupon_id = ?").run(row.coupon_id);
      log(req.merchantId, "removed", row.season, row.code);
      return null;
    }
    if (status !== 200) throw new Error(`Coupon ${row.coupon_id}: ${status}`);
    const c = json.data;
    return {
      id: c.id, season: row.season, code: c.code, type: c.type,
      amount: c.amount?.amount ?? c.amount, max: c.maximum_amount?.amount || null, currency: c.amount?.currency || "SAR",
      start: (c.start_date || row.created_at).slice(0, 10), end: c.expiry_date.slice(0, 10),
      paused: c.status !== "active", uses: c.statistics?.num_of_usage ?? 0,
    };
  }));
  res.json({ today: today(), coupons: coupons.filter(Boolean) });
});

app.post("/api/coupons", async (req, res) => {
  const { season, code, type, amount, max, start, end } = req.body;
  const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || "");
  const problem =
    !seasonByKey(season) ? "season" :
    !/^[A-Za-z0-9]{3,20}$/.test(code || "") ? "code" :
    !["percentage", "fixed"].includes(type) ? "type" :
    !(amount > 0) || (type === "percentage" && amount > 100) ? "amount" :
    type === "percentage" && !(max > 0) ? "max" :
    !isDate(start) || !isDate(end) || end < start ? "dates" :
    end <= today() ? "end_in_past" : null;
  if (problem) return res.status(400).json({ error: problem });

  const { status, json } = await salla(req.merchantId, "POST", "/coupons", {
    code: code.toUpperCase(),
    type,
    amount,
    ...(type === "percentage" && { maximum_amount: max }),
    start_date: `${start} 00:00:00`,
    expiry_date: `${end} 23:59:59`,
    free_shipping: false,
    exclude_sale_products: false,
  });
  if (status === 422) {
    const fields = json.error?.fields || {};
    return res.status(422).json({ error: Object.values(fields).flat()[0] || json.error?.message });
  }
  if (status !== 200 && status !== 201) throw new Error(`Create coupon: ${status}`);

  db.prepare("INSERT INTO planned_coupons (coupon_id, merchant_id, season, code) VALUES (?, ?, ?, ?)")
    .run(json.data.id, req.merchantId, season, json.data.code);
  log(req.merchantId, "created", season, json.data.code);
  res.status(201).json({ id: json.data.id, code: json.data.code });
});

app.delete("/api/coupons/:id", async (req, res) => {
  const row = db.prepare("SELECT * FROM planned_coupons WHERE coupon_id = ? AND merchant_id = ?").get(req.params.id, req.merchantId);
  if (!row) return res.status(404).json({ error: "not_found" });
  const { status } = await salla(req.merchantId, "DELETE", `/coupons/${row.coupon_id}`);
  if (status >= 300 && status !== 404) throw new Error(`Delete coupon: ${status}`);
  db.prepare("DELETE FROM planned_coupons WHERE coupon_id = ?").run(row.coupon_id);
  log(req.merchantId, "deleted", row.season, row.code);
  res.json({ deleted: true });
});

app.get("/api/activity", (req, res) => {
  res.json({
    items: db.prepare("SELECT action, season, code, at FROM activity WHERE merchant_id = ? ORDER BY id DESC LIMIT 30")
      .all(req.merchantId),
  });
});

app.use("/api", (err, req, res, next) => {
  console.error(err.message);
  res.status(502).json({ error: "salla_api" });
});

// 5. The page. Only the Salla dashboard may show it in a frame.
app.get("/app", (req, res) => {
  // Only the Salla dashboard (s.salla.sa) may show this page in a frame; other sites can't embed it.
  res.setHeader("Content-Security-Policy", "frame-ancestors https://s.salla.sa");
  res.sendFile(new URL("./public/app.html", import.meta.url).pathname);
});
app.use(express.static("public"));

const port = process.env.PORT || 3000;
app.listen(port, (err) => {
  if (err) throw err;
  console.log(`Coupon Planner is running on port ${port}`);
});
