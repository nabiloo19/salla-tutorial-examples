// Test helper: sends a signed app.subscription.started for the add-on to your own server,
// the same message Salla sends after a merchant buys it. Usage: node simulate-addon.mjs <merchant id>
import "dotenv/config";
import crypto from "node:crypto";

const merchant = Number(process.argv[2]);
if (!merchant) {
  console.log("Usage: node simulate-addon.mjs <merchant id>");
  process.exit(1);
}
const raw = JSON.stringify({
  event: "app.subscription.started",
  merchant,
  created_at: new Date().toLocaleString("sv-SE", { timeZone: "Asia/Riyadh" }), // Salla's format: Riyadh time, "YYYY-MM-DD HH:mm:ss"
  data: { subscription_id: 1, item_type: "addon", item_slug: "blocklist-monthly", plan_type: "external_recurring", plan_period: null, start_date: null },
});
const signature = crypto.createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET).update(raw).digest("hex");
const res = await fetch(`http://localhost:${process.env.PORT || 3000}/webhooks/salla`, {
  method: "POST",
  headers: { "Content-Type": "application/json", "X-Salla-Signature": signature },
  body: raw,
});
console.log(res.status === 200 ? "Add-on turned on for store " + merchant : "Rejected: " + res.status);
