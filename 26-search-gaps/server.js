import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import Database from "better-sqlite3";

const app = express();
const db = new Database("search-gaps.db");
db.exec(`
CREATE TABLE IF NOT EXISTS stores (
  merchant_id INTEGER PRIMARY KEY,
  access_token TEXT NOT NULL,
  secret TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS gaps (
  merchant_id INTEGER NOT NULL,
  key TEXT NOT NULL,
  query TEXT NOT NULL,
  searches INTEGER NOT NULL DEFAULT 0,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  product_name TEXT,
  product_url TEXT,
  PRIMARY KEY (merchant_id, key)
)`);

// "عبايه سوداء", "عباية  سوداء" and "ABAYA" should count as one gap each, not many.
function gapKey(query) {
  return query
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ً-ْـ]/g, "") // Arabic diacritics and tatweel
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

// 1. On install: keep the store's token, and give the store its own secret in the hidden "sync_secret" setting.
async function onAuthorize(merchantId, accessToken) {
  const old = db.prepare("SELECT secret FROM stores WHERE merchant_id = ?").get(merchantId);
  const secret = old?.secret || crypto.randomBytes(32).toString("hex");
  db.prepare(`INSERT INTO stores (merchant_id, access_token, secret) VALUES (?, ?, ?)
    ON CONFLICT(merchant_id) DO UPDATE SET access_token = excluded.access_token`).run(merchantId, accessToken, secret);

  const url = `https://api.salla.dev/admin/v2/apps/${process.env.SALLA_APP_ID}/settings`;
  const headers = { Authorization: `Bearer ${accessToken}`, Accept: "application/json", "Content-Type": "application/json" };
  // Saving app settings replaces every value, so read them first and send them all back.
  const current = await fetch(url, { headers }).then((r) => (r.ok ? r.json() : null));
  const settings = { ...(current?.data?.settings || {}), sync_secret: secret };
  const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(settings) });
  if (!res.ok) console.error("Could not save sync_secret for", merchantId, res.status);
}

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
    onAuthorize(event.merchant, event.data.access_token).catch((err) => console.error("authorize failed", err.message));
  }
  if (event.event === "app.uninstalled") {
    db.prepare("DELETE FROM stores WHERE merchant_id = ?").run(event.merchant);
    db.prepare("DELETE FROM gaps WHERE merchant_id = ?").run(event.merchant);
  }
});

// 2. Cloud Mode: the App Function sends every search that found nothing.
app.post("/salla/searches", express.json(), (req, res) => {
  const data = req.body || {};
  const store = db.prepare("SELECT secret FROM stores WHERE merchant_id = ?").get(Number(data.merchant_id));
  const got = String(req.get("Authorization") || "").replace(/^Bearer /, "");
  if (!store || got.length !== store.secret.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(store.secret))) {
    return res.status(401).json({ ok: false });
  }

  const query = String(data.query || "").trim().slice(0, 100);
  const key = gapKey(query);
  if (key.length < 2) return res.json({ ok: true, recorded: false });

  // A search that still finds nothing reopens a gap the catalog check marked as found. Dismissed gaps stay dismissed.
  const row = db.prepare(`INSERT INTO gaps (merchant_id, key, query, searches, first_seen, last_seen)
    VALUES (?, ?, ?, 1, datetime('now'), datetime('now'))
    ON CONFLICT(merchant_id, key) DO UPDATE SET
      searches = searches + 1, last_seen = excluded.last_seen,
      status = CASE WHEN status = 'dismissed' THEN 'dismissed' ELSE 'open' END
    RETURNING searches`).get(Number(data.merchant_id), key, query);
  res.json({ ok: true, recorded: true, searches: row.searches });
});

// 3. The dashboard page and its API. Every call proves which store it is with the embedded token.
async function merchantFromToken(token) {
  const check = await fetch("https://api.salla.dev/exchange-authority/v1/introspect", {
    method: "POST",
    headers: { "Content-Type": "application/json", "S-Source": process.env.SALLA_APP_ID },
    body: JSON.stringify({ token }),
  });
  if (!check.ok) return null;
  return (await check.json()).data?.merchant_id ?? null;
}

function gapsFor(merchantId) {
  const gaps = db.prepare(`SELECT key, query, searches, first_seen, last_seen, status, product_name, product_url
    FROM gaps WHERE merchant_id = ? AND status != 'dismissed' ORDER BY status = 'found', searches DESC, last_seen DESC LIMIT 50`)
    .all(merchantId);
  const total = db.prepare("SELECT COALESCE(SUM(searches), 0) AS n FROM gaps WHERE merchant_id = ? AND status != 'dismissed'").get(merchantId).n;
  return { gaps, total };
}

// Look each open gap up in the store's own catalog. If a product matches now, mark the gap as found.
async function recheck(merchantId) {
  const store = db.prepare("SELECT access_token FROM stores WHERE merchant_id = ?").get(merchantId);
  if (!store) return;
  const open = db.prepare("SELECT key, query FROM gaps WHERE merchant_id = ? AND status = 'open' ORDER BY searches DESC LIMIT 20").all(merchantId);
  for (const gap of open) {
    const url = `https://api.salla.dev/admin/v2/products?keyword=${encodeURIComponent(gap.query)}&per_page=1`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${store.access_token}`, Accept: "application/json" } });
    if (res.status === 429) break; // rate limited: the rest waits for the next check
    if (!res.ok) continue;
    const product = (await res.json()).data?.[0];
    if (product) {
      db.prepare("UPDATE gaps SET status = 'found', product_name = ?, product_url = ? WHERE merchant_id = ? AND key = ?")
        .run(product.name, product.urls?.customer || null, merchantId, gap.key);
    }
  }
}

app.post("/api/gaps", express.json(), async (req, res) => {
  const merchantId = await merchantFromToken(req.body.token);
  if (!merchantId) return res.status(401).end();
  if (req.body.action === "recheck") await recheck(merchantId);
  if (req.body.action === "dismiss") {
    db.prepare("UPDATE gaps SET status = 'dismissed' WHERE merchant_id = ? AND key = ?").run(merchantId, String(req.body.key));
  }
  res.json(gapsFor(merchantId));
});

app.use("/app", (req, res, next) => {
  res.setHeader("Content-Security-Policy", "frame-ancestors https://s.salla.sa");
  next();
});
app.get("/app", (req, res) => res.sendFile(new URL("./public/app.html", import.meta.url).pathname));

const port = Number(process.env.PORT) || 3000;
app.listen(port, (err) => {
  if (err) throw err;
  console.log(`Search Gaps running on port ${port}`);
});
