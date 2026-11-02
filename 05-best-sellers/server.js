// Best Sellers: shows this month's top 10 products inside the Salla merchant dashboard.
// Version 2 adds a Loyal customers card, which needs a new permission (Customers read). The app
// checks which scopes the store granted, and asks the merchant to update the app when one is missing.
//
// How it works: Salla sends the store's token on install (and again, with the new scopes, when the
// merchant updates the app); the dashboard page asks /api/report, which reads this month's orders from the
// Merchant API and builds both cards.
//
// Needs .env: SALLA_APP_ID and SALLA_WEBHOOK_SECRET (Partners Portal > your app); PORT is optional.
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

const app = express();
const db = new Database("tokens.db");
db.exec(`CREATE TABLE IF NOT EXISTS stores (
  merchant_id INTEGER PRIMARY KEY,
  access_token TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  scope TEXT NOT NULL DEFAULT ''
)`);

// Reports are cached for a few minutes so opening the page again doesn't re-read every order.
const reports = new Map(); // merchant_id -> { builtAt, report }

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

  // Sent on install, on every app update, and when the merchant reauthorizes the app.
  // data.scope lists what THIS store approved, for example "settings.read orders.read offline_access".
  if (event.event === "app.store.authorize") {
    const { access_token, refresh_token, expires, scope } = event.data;
    db.prepare(
      `INSERT INTO stores (merchant_id, access_token, refresh_token, expires_at, scope)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(merchant_id) DO UPDATE SET
         access_token = excluded.access_token,
         refresh_token = excluded.refresh_token,
         expires_at = excluded.expires_at,
         scope = excluded.scope`
    ).run(event.merchant, access_token, refresh_token, expires * 1000, scope || "");
    reports.delete(event.merchant); // new permissions: build the report again
    console.log(`Saved tokens for store ${event.merchant} (${scope})`);
  }

  // A signal only. The new tokens and scope arrive in the app.store.authorize that follows.
  if (event.event === "app.updated") {
    console.log(`Store ${event.merchant} updated the app`);
  }

  // The merchant removed the app: delete what we kept for the store.
  if (event.event === "app.uninstalled") {
    db.prepare("DELETE FROM stores WHERE merchant_id = ?").run(event.merchant);
    reports.delete(event.merchant);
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

// 3. Merchant API calls, made with the store's saved access token.
// Access tokens expire (see `expires`). To renew them, read "Keep Access Tokens Fresh".
class MissingScopeError extends Error {}

async function salla(accessToken, path) {
  const res = await fetch(`https://api.salla.dev/admin/v2${path}`, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
  });
  if (res.ok) return res.json();
  if (res.status === 404) return null; // for example, a customer who was deleted

  const body = await res.json().catch(() => ({}));
  const message = body.error?.message || "";
  // A token without the scope gets: 401 "The access token should have access to one of those scopes: customers.read"
  if ((res.status === 401 || res.status === 403) && message.includes("scopes")) {
    throw new MissingScopeError(message);
  }
  throw new Error(`${path} answered ${res.status}`);
}

// "customers.read_write" also allows reading, so it counts as "customers.read".
// The scopes the store granted come with its token (app.store.authorize). A feature that needs
// a scope the store hasn't granted yet shows an "update the app" message instead of failing.
function hasScope(granted, needed) {
  const scopes = granted.split(" ");
  const resource = needed.split(".")[0];
  return scopes.includes(needed) || scopes.includes(`${resource}.read_write`);
}

// 4. Best sellers: this month's orders, counted by product. Needs orders.read (version 1).
// Salla gives order times in Riyadh time, so "this month" means this month in Riyadh.
const dayIn = (date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(date); // 2026-10-18
const NOT_A_SALE = ["canceled", "payment_failed", "restored", "restoring"];

async function ordersThisMonth(accessToken) {
  const monthStart = dayIn(new Date()).slice(0, 8) + "01"; // 2026-10-01
  const dayBefore = dayIn(new Date(Date.parse(monthStart) - 12 * 60 * 60 * 1000)); // 2026-09-30

  // Ask from the day before so no early order is missed, then keep only this month's.
  const orders = [];
  let page = 1;
  let totalPages = 1;
  do {
    const body = await salla(accessToken, `/orders?from_date=${dayBefore}&per_page=30&page=${page}`);
    orders.push(...body.data);
    totalPages = body.pagination?.totalPages ?? 1;
    page++;
  } while (page <= totalPages);

  return orders.filter(
    (o) => !o.draft && o.date?.date >= monthStart && !NOT_A_SALE.includes(o.status?.slug)
  );
}

function bestSellers(orders) {
  const products = new Map(); // product name -> totals
  for (const order of orders) {
    for (const item of order.items || []) {
      const p = products.get(item.name) || { name: item.name, image: item.thumbnail || null, sold: 0, orders: 0 };
      p.sold += Number(item.quantity) || 0;
      p.orders += 1;
      p.image ||= item.thumbnail || null;
      products.set(item.name, p);
    }
  }
  return [...products.values()].sort((a, b) => b.sold - a.sold || b.orders - a.orders).slice(0, 10);
}

// 5. The new feature: loyal customers. Needs customers.read (version 2).
const LOYAL_FROM = 3; // orders
const MAX_LOOKUPS = 30; // customer endpoints allow 500 requests per 10 minutes

async function loyalCustomers(store, orders) {
  // Stores that installed before you added the scope don't have it yet. Don't even try.
  if (!hasScope(store.scope, "customers.read")) return { status: "needs_update" };

  const ids = [...new Set(orders.map((o) => o.customer?.id).filter(Boolean))].slice(0, MAX_LOOKUPS);
  const loyal = [];
  try {
    for (const id of ids) {
      const body = await salla(store.access_token, `/customers/${id}?fields[]=orders_count&fields[]=orders_amount`);
      if (!body) continue;
      const c = body.data;
      const ordersCount = Number(c.stats?.orders_count ?? c.orders_count ?? 0);
      if (ordersCount < LOYAL_FROM) continue;
      loyal.push({
        name: c.full_name || [c.first_name, c.last_name].filter(Boolean).join(" "),
        city: c.city || "",
        orders: ordersCount,
        spent: Number(c.stats?.orders_amount ?? c.orders_amount ?? 0),
      });
    }
  } catch (err) {
    if (err instanceof MissingScopeError) {
      // The saved scope said yes, but Salla says no. Trust Salla until the next app.store.authorize.
      const left = store.scope.split(" ").filter((s) => !s.startsWith("customers.")).join(" ");
      db.prepare("UPDATE stores SET scope = ? WHERE merchant_id = ?").run(left, store.merchant_id);
      return { status: "needs_update" };
    }
    console.error(`Store ${store.merchant_id} loyal customers:`, err.message);
    return { status: "unavailable" }; // never let this card break the rest of the page
  }
  loyal.sort((a, b) => b.orders - a.orders || b.spent - a.spent);
  return { status: "ready", customers: loyal.slice(0, 5) };
}

// 6. The report the page shows, and the page itself.
async function buildReport(store) {
  const orders = await ordersThisMonth(store.access_token);
  return {
    month: dayIn(new Date()).slice(0, 7), // 2026-10
    currency: orders[0]?.total?.currency || "SAR",
    ordersCount: orders.length,
    itemsSold: orders.reduce((sum, o) => sum + (o.items || []).reduce((s, i) => s + (Number(i.quantity) || 0), 0), 0),
    products: bestSellers(orders),
    loyal: await loyalCustomers(store, orders),
  };
}

app.post("/api/report", express.json(), async (req, res) => {
  const merchantId = await verifyDashboardToken(req.body?.token);
  if (!merchantId) return res.status(401).json({ error: "invalid_token" });

  const store = db.prepare("SELECT * FROM stores WHERE merchant_id = ?").get(merchantId);
  if (!store) return res.status(404).json({ error: "not_installed" });

  const cached = reports.get(merchantId);
  const maxAge = req.body.refresh ? 60 * 1000 : 10 * 60 * 1000; // Refresh: at most once a minute
  if (cached && Date.now() - cached.builtAt < maxAge) return res.json(cached.report);

  try {
    const report = await buildReport(store);
    reports.set(merchantId, { builtAt: Date.now(), report });
    res.json(report);
  } catch (err) {
    console.error(`Store ${merchantId}:`, err.message);
    res.status(502).json({ error: "salla_api" });
  }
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
  console.log(`Best Sellers is running on port ${port}`);
});
