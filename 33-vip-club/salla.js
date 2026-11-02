// Merchant API calls for a store, with its access token refreshed safely (one refresh at a time).
import db from "./db.js";

const API = "https://api.salla.dev/admin/v2";
const httpError = (status, message) => Object.assign(new Error(message), { status });

// A refresh token works only once, so two requests must never refresh the same store at the same time.
const refreshing = new Map();

async function accessToken(merchantId) {
  const store = db.prepare("SELECT * FROM stores WHERE merchant_id = ?").get(merchantId);
  if (!store) throw httpError(409, "store_not_connected");
  if (!store.expires_at || store.expires_at - Date.now() > 86_400_000) return store.access_token; // more than a day left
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

// An error with `status` means Salla answered no. Without one, no answer came: the call may still have worked.
export async function sallaApi(merchantId, path, { method = "GET", body } = {}) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    let res;
    try {
      res = await fetch(API + path, {
        method,
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${await accessToken(merchantId)}`,
          Accept: "application/json",
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 429) { // rate limited: wait, then try again
      await new Promise((r) => setTimeout(r, Number(res.headers.get("Retry-After") || 2) * 1000));
      continue;
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw httpError(res.status, json.error?.message || `Salla API ${res.status}`);
    return json;
  }
  throw httpError(429, "rate_limited");
}
