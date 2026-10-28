// Sends one signed billing event to your local server, signed the way Salla signs webhooks.
// Test Plans covers the trial and the plans. Use this for add-ons and cancellations.
//   node send-test-event.mjs <merchant_id> app.subscription.started more-items
//   node send-test-event.mjs <merchant_id> app.subscription.canceled
import "dotenv/config";
import crypto from "node:crypto";

const [merchant, event, addon] = process.argv.slice(2);
if (!merchant || !event) throw new Error("Usage: node send-test-event.mjs <merchant_id> <event> [add-on slug]");

// Salla's created_at is Riyadh time, "YYYY-MM-DD HH:mm:ss". Ours must match so event order still works.
const now = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Riyadh" });
const body = JSON.stringify({
  event,
  merchant: Number(merchant),
  created_at: now,
  data: addon
    ? { item_type: "addon", item_slug: addon, plan_type: "once", start_date: now, end_date: null, features: [] }
    : { item_type: "plan", item_slug: null, features: [] }, // a cancel without end_date keeps the stored one
});
const signature = crypto.createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET).update(body).digest("hex");

const res = await fetch(`http://localhost:${process.env.PORT || 3000}/webhooks/salla`, {
  method: "POST",
  headers: { "Content-Type": "application/json", "X-Salla-Signature": signature },
  body,
});
console.log(event, addon || "plan", "->", res.status, await res.text());
