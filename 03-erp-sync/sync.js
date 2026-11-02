// The two syncs between Salla and the ERP. The ERP's address and key are the merchant's
// app settings (erp_url, erp_key, optional erp_branch_id), saved in stores.settings.
import db from "./db.js";
import { sallaApi } from "./salla.js";

const settingsFor = (merchantId) =>
  JSON.parse(db.prepare("SELECT settings FROM stores WHERE merchant_id = ?").get(merchantId)?.settings || "{}");

// ---------- ERP to Salla: stock, every 15 minutes ----------

// Asks the ERP only for what changed since the last run, then updates Salla in batches of 50 by SKU.
export async function syncStock(merchantId) {
  const cfg = settingsFor(merchantId);
  if (!cfg.erp_url || !cfg.erp_key) return { skipped: "not_configured" };
  const since = db.prepare("SELECT last_sync FROM stores WHERE merchant_id = ?").get(merchantId)?.last_sync ?? "1970-01-01T00:00:00Z";
  const startedAt = new Date().toISOString();

  // Your ERP's API will look different: this is the one call to adapt.
  const erp = await fetch(`${cfg.erp_url}/stock?changed_since=${encodeURIComponent(since)}`, {
    headers: { Authorization: `Bearer ${cfg.erp_key}` },
    signal: AbortSignal.timeout(20_000),
  });
  if (!erp.ok) throw new Error(`ERP ${erp.status}`);
  const rows = await erp.json(); // [{ sku: "TS-BLU-M", on_hand: 14 }, ...]

  let failed = 0;
  for (let i = 0; i < rows.length; i += 50) {
    const products = rows.slice(i, i + 50).map((r) => ({
      identifer_type: "sku", // spelled exactly like this in the API
      identifer: r.sku,
      quantity: Math.max(0, Math.floor(r.on_hand)),
      mode: "overwrite", // the ERP owns stock and sends the full number
      ...(Number(cfg.erp_branch_id) ? { branch: Number(cfg.erp_branch_id) } : {}),
    }));
    try {
      // One Merchant API call updates up to 50 products by SKU.
      await sallaApi(merchantId, "POST", "/products/quantities/bulk", { products });
    } catch (err) {
      failed += products.length;
      console.error("Bulk update failed for store", merchantId, err.message);
    }
  }
  // Only a clean run moves the bookmark, so failed SKUs are sent again next time.
  if (!failed) db.prepare("UPDATE stores SET last_sync = ? WHERE merchant_id = ?").run(startedAt, merchantId);
  console.log(`Stock sync for store ${merchantId}: ${rows.length} changed, ${failed} failed`);
  return { changed: rows.length, failed };
}

// ---------- Salla to ERP: every new order, through a queue that survives restarts ----------

// Called from the webhook: only saves the order, so the webhook can answer at once.
// INSERT OR IGNORE: if Salla delivers the same order twice, it's queued once.
export function queueOrder(merchantId, order) {
  db.prepare(`INSERT OR IGNORE INTO order_jobs (merchant_id, order_id, order_json, next_at) VALUES (?, ?, ?, ?)`)
    .run(merchantId, order.id, JSON.stringify(order), Date.now());
}

async function pushOrder(job) {
  const cfg = settingsFor(job.merchant_id);
  if (!cfg.erp_url || !cfg.erp_key) throw new Error("not_configured");
  const order = JSON.parse(job.order_json);
  const res = await fetch(`${cfg.erp_url}/sales-orders`, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.erp_key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      external_id: `salla-${order.id}`, // the ERP rejects a second order with the same id
      reference: order.reference_id,
      lines: (order.items || []).map((it) => ({ sku: it.sku, qty: it.quantity, price: it.amounts?.total?.amount })),
      total: order.amounts?.total?.amount,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 409) return; // the ERP already has it: done
  if (!res.ok) throw new Error(`ERP ${res.status}`);
}

// Sends due orders one by one. A failure waits longer each time: 1, 2, 4 ... minutes, up to 8 tries.
export async function workOrders() {
  const due = db.prepare("SELECT * FROM order_jobs WHERE status = 'waiting' AND next_at <= ? ORDER BY next_at LIMIT 20").all(Date.now());
  for (const job of due) {
    try {
      await pushOrder(job);
      db.prepare("UPDATE order_jobs SET status = 'sent', error = NULL WHERE merchant_id = ? AND order_id = ?").run(job.merchant_id, job.order_id);
      console.log("Order", job.order_id, "sent to the ERP");
    } catch (err) {
      const tries = job.tries + 1;
      db.prepare("UPDATE order_jobs SET tries = ?, next_at = ?, status = ?, error = ? WHERE merchant_id = ? AND order_id = ?")
        .run(tries, Date.now() + 2 ** (tries - 1) * 60_000, tries >= 8 ? "failed" : "waiting", err.message, job.merchant_id, job.order_id);
      console.error("Order", job.order_id, "not sent:", err.message, tries >= 8 ? "(gave up)" : `(try ${tries})`);
    }
  }
}
