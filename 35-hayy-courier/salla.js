// Merchant API calls for a store: keeping its token fresh and pushing shipment status updates to Salla.
import { db } from "./db.js";

const API = process.env.SALLA_API_BASE || "https://api.salla.dev/admin/v2";
const refreshing = new Map(); // merchant_id -> Promise, so one refresh runs at a time

// Salla refresh tokens work once. Refresh a day before expiry, one request per merchant.
async function accessToken(merchantId) {
  const m = db.prepare("SELECT * FROM merchants WHERE merchant_id = ? AND active = 1").get(merchantId);
  if (!m?.access_token) throw new Error("This store has no access token. Reinstall the app.");
  if (m.expires_at - Date.now() / 1000 > 86400) return m.access_token;

  if (!refreshing.has(merchantId)) {
    const job = (async () => {
      const res = await fetch("https://accounts.salla.sa/oauth2/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: m.refresh_token,
          client_id: process.env.SALLA_CLIENT_ID,
          client_secret: process.env.SALLA_CLIENT_SECRET,
        }),
      });
      if (!res.ok) throw new Error(`Token refresh failed (${res.status})`);
      const t = await res.json();
      db.prepare(
        "UPDATE merchants SET access_token = ?, refresh_token = ?, expires_at = ? WHERE merchant_id = ?"
      ).run(t.access_token, t.refresh_token, t.expires, merchantId); // `expires` is a Unix timestamp
      return t.access_token;
    })().finally(() => refreshing.delete(merchantId));
    refreshing.set(merchantId, job);
  }
  return refreshing.get(merchantId);
}

// PUT /shipments/{id}: shipment_number and status are required
export async function updateShipment(merchantId, sallaId, body) {
  const token = await accessToken(merchantId);
  const res = await fetch(`${API}/shipments/${sallaId}`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = json?.error?.message || `Salla answered ${res.status}`;
    throw new Error(msg);
  }
  return json.data;
}
