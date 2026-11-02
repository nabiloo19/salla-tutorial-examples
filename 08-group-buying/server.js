// Group Buying: customers start a group on a product page and share it; if it fills in time, every
// member gets a single-use coupon for the group price.
//
// The tutorial's lesson is authentication on both sides:
//   - Merchant side: the dashboard page swaps Salla's short-lived embedded token for our own signed
//     session (/api/session), checked on every merchant call.
//   - Customer side: the store snippet sends the customer's Salla login token, and we ask Salla who
//     it is. A customer id sent by the browser is never trusted.
//
// Files: server.js (webhooks, routes), groups.js (deals, groups and coupons in SQLite), session.js
// (signed sessions), app.html (dashboard page), snippet.js (the product page box),
// attack-test.js (npm run attack: tries the common attacks and expects each to fail).
// Needs .env: SALLA_APP_ID, SALLA_CLIENT_ID, SALLA_CLIENT_SECRET, SALLA_WEBHOOK_SECRET, SESSION_SECRET;
// optional SESSION_MINUTES and PORT.
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import { createSession, readSession } from "./session.js";
import * as groups from "./groups.js";

for (const key of ["SALLA_APP_ID", "SALLA_CLIENT_ID", "SALLA_CLIENT_SECRET", "SALLA_WEBHOOK_SECRET", "SESSION_SECRET"]) {
  if (!process.env[key]) throw new Error(`Missing ${key} in .env`);
}

const app = express();
const SALLA_API = "https://api.salla.dev/admin/v2";

// ---------- 1. Webhooks: check the signature, save the store's tokens ----------

// Salla signs every webhook: HMAC-SHA256 of the raw body with your webhook secret, sent in
// X-Salla-Signature. Compared in constant time, so the check doesn't leak how much matched.
function fromSalla(raw, signature) {
  const expected = Buffer.from(crypto.createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET).update(raw).digest("hex"));
  const given = Buffer.from(signature || "");
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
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
    groups.saveTokens(event.merchant, { access_token, refresh_token, expires_at: expires * 1000 }); // expires is a Unix time in seconds
    console.log("Connected store", event.merchant);
  }
  // The merchant removed the app: delete what we kept for the store.
  if (event.event === "app.uninstalled") {
    groups.forgetStore(event.merchant);
    console.log("Removed the data of store", event.merchant);
  }
});

// ---------- 2. Merchant API calls, with a safe token refresh ----------

const refreshing = new Map(); // one refresh at a time per store: a refresh token works only once

async function accessToken(merchantId) {
  const store = groups.getStore(merchantId);
  if (!store) throw Object.assign(new Error("store_not_connected"), { status: 409 });
  if (store.expires_at - Date.now() > 86_400_000) return store.access_token; // more than a day left
  if (!refreshing.has(merchantId)) {
    refreshing.set(merchantId, refreshTokens(store).finally(() => refreshing.delete(merchantId)));
  }
  return refreshing.get(merchantId);
}

async function refreshTokens(store) {
  const res = await fetch("https://accounts.salla.sa/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: store.refresh_token,
      client_id: process.env.SALLA_CLIENT_ID,
      client_secret: process.env.SALLA_CLIENT_SECRET,
    }),
  });
  if (!res.ok) throw Object.assign(new Error("token_refresh_failed"), { status: 502 });
  const t = await res.json();
  groups.saveTokens(store.merchant_id, {
    access_token: t.access_token,
    refresh_token: t.refresh_token, // save the new one: the old refresh token is dead now
    expires_at: Date.now() + t.expires_in * 1000, // here it is a duration in seconds
  });
  return t.access_token;
}

async function sallaApi(merchantId, method, path, body) {
  const res = await fetch(SALLA_API + path, {
    method,
    headers: { Authorization: `Bearer ${await accessToken(merchantId)}`, "Content-Type": "application/json", Accept: "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json.error?.message || `Salla API ${res.status}`), { status: 502 });
  return json;
}

// ---------- 3. The dashboard page. Only the Salla dashboard may show it in a frame. ----------

app.get("/app", (req, res) => {
  // Only the Salla dashboard (s.salla.sa) may show this page in a frame; other sites can't embed it.
  res.setHeader("Content-Security-Policy", "frame-ancestors https://s.salla.sa");
  res.sendFile("app.html", { root: import.meta.dirname });
});

// ---------- 4. Swap Salla's short-lived token for our own session ----------

app.post("/api/session", express.json(), async (req, res) => {
  const token = req.body?.token;
  if (typeof token !== "string" || !token) return res.status(401).json({ error: "no_token" });

  let answer;
  try {
    answer = await fetch("https://api.salla.dev/exchange-authority/v1/introspect", {
      method: "POST",
      headers: { "Content-Type": "application/json", "S-Source": process.env.SALLA_APP_ID },
      body: JSON.stringify({ token }),
    });
  } catch {
    return res.status(502).json({ error: "salla_unreachable" });
  }
  const body = await answer.json().catch(() => ({}));
  if (!answer.ok || !body.success || !body.data?.merchant_id) {
    return res.status(401).json({ error: "invalid_token" });
  }

  // The store id comes from Salla's answer. Never from the browser.
  const { merchant_id, user_id, exp } = body.data;
  if (new Date(exp).getTime() <= Date.now()) return res.status(401).json({ error: "expired_token" }); // exp is an ISO date string

  res.json(createSession({ merchant: merchant_id, user: user_id }));
});

// Every /api/merchant request must carry our session. The store id is read from it, nothing else.
function requireSession(req, res, next) {
  const session = readSession((req.get("Authorization") || "").replace(/^Bearer /, ""));
  if (!session) return res.status(401).json({ error: "session_expired" });
  req.merchantId = session.merchant;
  next();
}

app.use("/api/merchant", requireSession, express.json());

app.get("/api/merchant/overview", (req, res) => {
  res.json(groups.overview(req.merchantId));
});

app.get("/api/merchant/products", async (req, res, next) => {
  try {
    const keyword = String(req.query.q || "").slice(0, 60);
    const { data } = await sallaApi(req.merchantId, "GET", `/products?keyword=${encodeURIComponent(keyword)}`);
    res.json(data.map((p) => ({ id: p.id, name: p.name, price: p.price?.amount, image: p.thumbnail || p.main_image || "" })));
  } catch (err) {
    next(err);
  }
});

app.post("/api/merchant/deals", async (req, res, next) => {
  const groupSize = Number(req.body.group_size);
  const groupPrice = Math.round(Number(req.body.group_price) * 100) / 100;
  const hours = Number(req.body.hours);
  const productId = Number(req.body.product_id);
  if (!Number.isInteger(productId) || productId <= 0) return res.status(400).json({ error: "bad_product" });
  if (!Number.isInteger(groupSize) || groupSize < 2 || groupSize > 20) return res.status(400).json({ error: "bad_group_size" });
  if (![24, 48, 72].includes(hours)) return res.status(400).json({ error: "bad_hours" });
  if (!(groupPrice > 0)) return res.status(400).json({ error: "bad_price" });
  try {
    // The regular price comes from Salla too, not from the form.
    const { data: p } = await sallaApi(req.merchantId, "GET", `/products/${productId}`);
    const product = { id: p.id, name: p.name, price: p.price.amount, image: p.thumbnail || p.main_image || "" };
    if (groupPrice >= product.price) return res.status(400).json({ error: "price_not_lower" });
    res.status(201).json(groups.createDeal(req.merchantId, product, { groupSize, groupPrice, hours }));
  } catch (err) {
    if (err.code === "SQLITE_CONSTRAINT_UNIQUE") return res.status(409).json({ error: "deal_exists" });
    next(err);
  }
});

app.post("/api/merchant/deals/:id/stop", (req, res) => {
  if (!groups.stopDeal(req.merchantId, Number(req.params.id))) return res.status(404).json({ error: "not_found" });
  res.json({ stopped: true });
});

// ---------- 5. The store side: the same rule, the customer comes from Salla ----------

// Ask Salla who owns this customer token, for this store. Returns { id, first_name } or null.
async function verifyCustomer(storeId, token) {
  if (typeof token !== "string" || !token) return null;
  try {
    const res = await fetch("https://api.salla.dev/store/v1/auth/user", {
      headers: { Authorization: `Bearer ${token}`, "Store-Identifier": String(storeId), Accept: "application/json" },
    });
    if (!res.ok) return null;
    const { data } = await res.json();
    return data?.id ? { id: Number(data.id), first_name: String(data.first_name || "").slice(0, 40) } : null;
  } catch {
    return null;
  }
}

// When a group fills, every member gets a single-use coupon for this product only.
const issuing = new Map();
function issueCoupons(group) {
  if (!issuing.has(group.id)) {
    const work = (async () => {
      for (const m of group.members.filter((x) => !x.coupon_code)) {
        const code = "GB" + crypto.randomBytes(4).toString("hex").toUpperCase();
        await sallaApi(group.merchant_id, "POST", "/coupons", {
          code,
          type: "fixed",
          amount: Math.round((group.regular_price - group.group_price) * 100) / 100,
          free_shipping: false,
          exclude_sale_products: false,
          is_group: false,
          expiry_date: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10),
          usage_limit: 1,
          usage_limit_per_user: 1,
          products_include: [String(group.product_id)],
        });
        groups.saveCoupon(group.id, m.customer_id, code);
      }
    })().finally(() => issuing.delete(group.id));
    issuing.set(group.id, work);
  }
  return issuing.get(group.id);
}

// What a customer may see. Other members stay anonymous; a coupon is shown only to its owner.
function view(group, customer) {
  const me = customer && group.members.find((m) => m.customer_id === customer.id);
  return {
    id: group.id,
    status: groups.status(group),
    group_size: group.group_size,
    joined: group.members.length,
    ends_at: group.ends_at,
    group_price: group.group_price,
    regular_price: group.regular_price,
    member: Boolean(me),
    coupon: me?.coupon_code || null,
  };
}

// The snippet runs on the store's own domain, so these routes allow any origin.
// They carry no cookies: a customer is proven only by the token in the body.
app.use("/api/store/:storeId", (req, res, next) => {
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();
  req.storeId = Number(req.params.storeId);
  if (!groups.getStore(req.storeId)) return res.status(404).json({ error: "store_not_connected" });
  next();
}, express.json());

async function requireCustomer(req, res, next) {
  req.customer = await verifyCustomer(req.storeId, req.body?.token);
  if (!req.customer) return res.status(401).json({ error: "login_required" });
  next();
}

app.get("/api/store/:storeId/products/:productId", (req, res) => {
  const deal = groups.findLiveDeal(req.storeId, Number(req.params.productId));
  if (!deal) return res.json({ deal: null });
  const { group_size, group_price, regular_price, hours } = deal;
  res.json({ deal: { group_size, group_price, regular_price, hours } });
});

app.get("/api/store/:storeId/groups/:groupId", (req, res) => {
  const group = groups.getGroup(req.params.groupId);
  if (!group || group.merchant_id !== req.storeId) return res.status(404).json({ error: "not_found" });
  res.json(view(group));
});

app.post("/api/store/:storeId/groups", requireCustomer, (req, res) => {
  const deal = groups.findLiveDeal(req.storeId, Number(req.body.product_id));
  if (!deal) return res.status(404).json({ error: "no_deal" });
  res.status(201).json(view(groups.startGroup(deal, req.customer), req.customer));
});

app.post("/api/store/:storeId/groups/:groupId/join", requireCustomer, async (req, res) => {
  const { group, filled, error } = groups.joinGroup(req.params.groupId, req.storeId, req.customer);
  if (error === "not_found") return res.status(404).json({ error });
  if (error) return res.status(409).json({ error, ...view(group, req.customer) });
  if (filled) await issueCoupons(group).catch((err) => console.error("Coupons not created yet:", err.message));
  res.json(view(groups.getGroup(group.id), req.customer));
});

app.post("/api/store/:storeId/groups/:groupId/me", requireCustomer, async (req, res) => {
  let group = groups.getGroup(req.params.groupId);
  if (!group || group.merchant_id !== req.storeId) return res.status(404).json({ error: "not_found" });
  const mine = group.members.find((m) => m.customer_id === req.customer.id);
  if (group.completed_at && mine && !mine.coupon_code) {
    await issueCoupons(group).catch((err) => console.error("Coupons not created yet:", err.message));
    group = groups.getGroup(group.id);
  }
  res.json(view(group, req.customer));
});

// ---------- errors ----------

app.use((err, req, res, next) => {
  console.error(err.message);
  res.status(err.status || 500).json({ error: err.message });
});

const port = process.env.PORT || 3000;
app.listen(port, (err) => {
  if (err) throw err;
  console.log(`Group Buying is running on http://localhost:${port}`);
});
