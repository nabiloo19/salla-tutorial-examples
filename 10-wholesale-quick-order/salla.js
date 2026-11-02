// Merchant API calls for a store, with its access token refreshed safely (one refresh at a time).
import * as db from "./db.js";

const ADMIN_API = "https://api.salla.dev/admin/v2";
const httpError = (status, message) => Object.assign(new Error(message), { status });

// ---------- 1. A fresh access token, refreshed by one caller at a time ----------

const refreshing = new Map(); // a refresh token works only once, so never refresh twice in parallel

async function accessToken(merchantId) {
  const store = db.getStore(merchantId);
  if (!store) throw httpError(409, "store_not_connected");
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
  const t = await res.json().catch(() => ({}));
  if (!res.ok || !t.access_token) throw httpError(502, "token_refresh_failed");
  db.saveTokens(store.merchant_id, {
    access_token: t.access_token,
    refresh_token: t.refresh_token, // save the new one: the old refresh token is dead now
    expires_at: Date.now() + t.expires_in * 1000, // a duration in seconds
  });
  return t.access_token;
}

// ---------- 2. Merchant API calls for one store ----------

export async function sallaApi(merchantId, method, path, body) {
  const res = await fetch(ADMIN_API + path, {
    method,
    headers: {
      Authorization: `Bearer ${await accessToken(merchantId)}`,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw httpError(res.status === 404 ? 404 : 502, json.error?.message || `Salla API ${res.status}`);
  return json;
}

// ---------- 3. Give the App Function its store's secret ----------

// Updating app settings replaces every value, so read them first and send them all back.
export async function writeFunctionSecret(merchantId, secret) {
  const path = `/apps/${process.env.SALLA_APP_ID}/settings`;
  const current = await sallaApi(merchantId, "GET", path).catch(() => null);
  const settings = { ...(current?.data?.settings || {}), function_secret: secret };
  await sallaApi(merchantId, "POST", path, settings);
}

// ---------- 4. Who is this customer, and are they a wholesale customer? ----------

// The snippet sends the customer's login token. Salla's store API says whose it is.
export async function verifyCustomer(storeId, token) {
  if (typeof token !== "string" || !token || token.length > 4000) return null;
  try {
    const res = await fetch("https://api.salla.dev/store/v1/auth/user", {
      headers: { Authorization: `Bearer ${token}`, "Store-Identifier": String(storeId), Accept: "application/json" },
    });
    if (!res.ok) return null;
    const { data } = await res.json();
    return data?.id ? { id: Number(data.id) } : null;
  } catch {
    return null;
  }
}

// Customer Details lists the groups a customer belongs to (customers.read).
export async function customerGroups(merchantId, customerId) {
  const { data } = await sallaApi(merchantId, "GET", `/customers/${customerId}`);
  return Array.isArray(data?.groups) ? data.groups.map(Number) : [];
}

// ---------- 5. The products for the table, a few pages at most ----------

export async function listProducts(merchantId, maxPages = 4) {
  const all = [];
  for (let page = 1; page <= maxPages; page++) {
    const body = await sallaApi(merchantId, "GET", `/products?status=sale&per_page=50&page=${page}`);
    all.push(...(Array.isArray(body.data) ? body.data : []));
    const p = body.pagination || {};
    const more = p.next ? true : Number(p.currentPage || p.current || page) < Number(p.totalPages || 0);
    if (!more) break;
  }
  return all;
}
