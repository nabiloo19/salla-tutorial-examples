// Search Gaps: shows the merchant what customers search for in the store and find nothing, grouped
// across spellings, so they know what to stock next.
//
// How it works:
//   1. An App Function on products.searched (function.ts) runs inside Salla for every store search.
//      For searches with no results it sends the words here, signed with FUNCTION_KEY.
//   2. We count each gap under one key for all spellings (gapKey), per store.
//   3. The dashboard page (public/app.html) lists the gaps; "Check catalog" looks for products that
//      now match and marks those gaps as covered.
//   snippet.js shows the browser side: a custom analytics event when a search finds nothing.
//
// Needs .env: SALLA_APP_ID, SALLA_WEBHOOK_SECRET, FUNCTION_KEY (openssl rand -hex 32, also pasted
// into function.ts); optional PORT.
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import Database from "better-sqlite3";

const app = express();
const db = new Database("search-gaps.db");
db.exec(`
CREATE TABLE IF NOT EXISTS stores (
  merchant_id INTEGER PRIMARY KEY,
  access_token TEXT NOT NULL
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

// 1. On install: keep the store's token. The catalog check uses it to look for products that now match a gap.
function onAuthorize(merchantId, accessToken) {
  db.prepare(`INSERT INTO stores (merchant_id, access_token) VALUES (?, ?)
    ON CONFLICT(merchant_id) DO UPDATE SET access_token = excluded.access_token`).run(merchantId, accessToken);
}

// Salla signs every webhook: HMAC-SHA256 of the raw body with your webhook secret, sent in
// X-Salla-Signature. Compared in constant time, so the check doesn't leak how much matched.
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
    onAuthorize(event.merchant, event.data.access_token);
  }
  // The merchant removed the app: delete what we kept for the store.
  if (event.event === "app.uninstalled") {
    db.prepare("DELETE FROM stores WHERE merchant_id = ?").run(event.merchant);
    db.prepare("DELETE FROM gaps WHERE merchant_id = ?").run(event.merchant);
  }
});

// 2. Cloud Mode: the App Function sends every search that found nothing, signed with the key only your function holds.
const FUNCTION_KEY = Buffer.from(process.env.FUNCTION_KEY || "");
app.post("/salla/searches", express.json(), (req, res) => {
  const data = req.body || {};
  const got = Buffer.from(String(req.get("Authorization") || "").replace(/^Bearer /, ""));
  if (FUNCTION_KEY.length < 32 || got.length !== FUNCTION_KEY.length || !crypto.timingSafeEqual(got, FUNCTION_KEY)) {
    return res.status(401).json({ ok: false });
  }
  // Only stores that installed the app get a dashboard.
  if (!db.prepare("SELECT 1 FROM stores WHERE merchant_id = ?").get(Number(data.merchant_id))) {
    return res.status(404).json({ ok: false });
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
  // Only the Salla dashboard (s.salla.sa) may show this page in a frame; other sites can't embed it.
  res.setHeader("Content-Security-Policy", "frame-ancestors https://s.salla.sa");
  next();
});
app.get("/app", (req, res) => res.sendFile(new URL("./public/app.html", import.meta.url).pathname));

const port = Number(process.env.PORT) || 3000;
app.listen(port, (err) => {
  if (err) throw err;
  console.log(`Search Gaps running on port ${port}`);
});
