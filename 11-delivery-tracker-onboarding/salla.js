// Merchant API calls for a store, with token refresh, and writing the store's function secret into its app settings.
import db from "./db.js";

const ADMIN_API = "https://api.salla.dev/admin/v2";
const httpError = (status, message) => Object.assign(new Error(message), { status });

// A refresh token works only once, so two requests must never refresh the same store at the same time.
const refreshing = new Map();

async function accessToken(merchantId) {
  const store = db.prepare("SELECT * FROM stores WHERE merchant_id = ?").get(merchantId);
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
  db.prepare("UPDATE stores SET access_token = ?, refresh_token = ?, expires_at = ? WHERE merchant_id = ?")
    .run(t.access_token, t.refresh_token, Date.now() + t.expires_in * 1000, store.merchant_id);
  return t.access_token;
}

async function sallaApi(merchantId, method, path, body) {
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
  if (!res.ok) throw httpError(502, json.error?.message || `Salla API ${res.status}`);
  return json;
}

// The App Functions read the secret from context.settings. Saving app settings replaces
// every value, so read the current ones first and send them all back.
export async function writeFunctionSecret(merchantId, secret) {
  const path = `/apps/${process.env.SALLA_APP_ID}/settings`;
  const current = await sallaApi(merchantId, "GET", path).catch(() => null);
  await sallaApi(merchantId, "POST", path, { ...(current?.data?.settings || {}), function_secret: secret });
}
