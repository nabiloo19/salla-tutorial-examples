// Everything that talks to Salla: the Custom Mode (OAuth) steps, a fresh access token per
// store, Merchant API calls, and checking a customer's login token with the store API.
import * as db from "./db.js";

const ACCOUNTS = "https://accounts.salla.sa/oauth2";
const ADMIN_API = "https://api.salla.dev/admin/v2";
export const REDIRECT_URI = `${process.env.APP_URL}/callback`;

// offline_access gets you a refresh token. The rest must match App Scope in the Portal.
const SCOPES = "offline_access settings.read products.read orders.read webhooks.read_write";

const httpError = (status, message) => Object.assign(new Error(message), { status });

// ---------- 1. Send the merchant to Salla ----------

export function authorizeUrl(state) {
  const url = new URL(`${ACCOUNTS}/auth`);
  url.search = new URLSearchParams({
    client_id: process.env.SALLA_CLIENT_ID,
    response_type: "code",
    redirect_uri: REDIRECT_URI,
    scope: SCOPES,
    state,
  }).toString();
  return url.toString();
}

// ---------- 2. Swap the code for tokens ----------

async function tokenRequest(fields) {
  const res = await fetch(`${ACCOUNTS}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      ...fields,
      client_id: process.env.SALLA_CLIENT_ID,
      client_secret: process.env.SALLA_CLIENT_SECRET,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    // invalid_grant: the code or refresh token was already used, or has expired.
    throw httpError(502, `token request failed (${res.status} ${data.error || ""})`);
  }
  if (!data.refresh_token) throw httpError(502, "no refresh token: add offline_access to the scope");
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: expiresAt(data),
    scope: data.scope,
  };
}

export function exchangeCode(code) {
  return tokenRequest({ grant_type: "authorization_code", code, redirect_uri: REDIRECT_URI });
}

// Turn the response's expiry into milliseconds, whichever form it comes in.
function expiresAt(data) {
  if (data.expires_in) return Date.now() + data.expires_in * 1000; // a duration
  if (data.expires > 1_000_000_000) return data.expires * 1000;     // a Unix timestamp
  return Date.now() + data.expires * 1000;                          // seconds from now
}

// ---------- 3. Which store is this? ----------

export async function getMerchant(accessToken) {
  const res = await fetch(`${ACCOUNTS}/user/info`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw httpError(502, `user/info failed (${res.status})`);
  const body = await res.json();
  const merchant = (body.data ?? body).merchant;
  if (!merchant?.id) throw httpError(502, "user/info: no merchant id");
  return merchant;
}

// ---------- 4. A fresh access token, refreshed by one caller at a time ----------

const DAY = 86_400_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function accessToken(merchantId) {
  let store = db.getStore(merchantId);
  if (!store) throw httpError(409, "store_not_connected");
  if (store.expires_at - Date.now() > DAY) return store.access_token; // more than a day left

  // A refresh token works once. Two refreshes with the same one can end the
  // store's connection, so only the caller holding the lock may refresh.
  const giveUpAt = Date.now() + 15_000;
  while (!db.takeRefreshLock(merchantId)) {
    if (Date.now() > giveUpAt) throw httpError(503, "token_refresh_busy");
    await sleep(200);
  }
  try {
    store = db.getStore(merchantId); // read again: the caller before us may have refreshed already
    if (store.expires_at - Date.now() > DAY) return store.access_token;
    const tokens = await tokenRequest({ grant_type: "refresh_token", refresh_token: store.refresh_token });
    db.saveTokens(merchantId, tokens); // save BOTH: the old refresh token is dead now
    return tokens.access_token;
  } finally {
    db.releaseRefreshLock(merchantId);
  }
}

// ---------- 5. Call the Merchant API for a store ----------

export async function sallaApi(merchantId, path) {
  const res = await fetch(ADMIN_API + path, {
    headers: { Authorization: `Bearer ${await accessToken(merchantId)}`, Accept: "application/json" },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw httpError(res.status === 404 ? 404 : 502, body.error?.message || `Salla API ${res.status}`);
  return body.data;
}

// ---------- 6. Who is this customer? ----------

// The snippet sends the customer's login token. Salla's store API says whose it is.
// Returns { id, first_name } or null.
export async function verifyCustomer(storeId, token) {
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
