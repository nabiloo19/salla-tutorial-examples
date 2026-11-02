// CRM Sync: keeps a store's customers in your CRM, created or updated from Salla's customer events.
//
// Salla sends customer.* events to /webhooks/salla; customers.js upserts each customer into the CRM.
// mock-crm.js is a stand-in CRM for testing.
//
// Needs .env: SALLA_WEBHOOK_SECRET, CRM_URL and CRM_KEY (your CRM; the mock ignores the key).
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import { applyCustomerEvent } from "./customers.js";

const app = express();

// Salla signs every webhook: HMAC-SHA256 of the raw request body with your webhook secret,
// sent in the X-Salla-Signature header. A request without the right signature isn't from Salla.
// timingSafeEqual compares in constant time, so the check doesn't leak how much matched.
function fromSalla(raw, signature) {
  const expected = crypto.createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET).update(raw).digest("hex");
  const a = Buffer.from(expected), b = Buffer.from(signature || "");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Salla posts every event to this one URL (the Webhook URL in the Partners Portal).
// express.raw keeps the body as bytes: the signature is over the exact bytes Salla sent.
app.post("/webhooks/salla", express.raw({ type: "*/*" }), (req, res) => {
  if (!fromSalla(req.body, req.get("X-Salla-Signature"))) return res.status(401).end();
  res.status(200).end();

  // Already answered 200 above: Salla waits only a few seconds and retries slow or failed answers,
  // so the real work happens after the answer. evt.event names the event, evt.merchant is the
  // store id, evt.data the order, product, cart or customer.
  const evt = JSON.parse(req.body.toString("utf8"));
  if (evt.event.startsWith("customer.")) {
    applyCustomerEvent(evt).catch((err) => console.error("CRM sync failed:", err.message));
  }
});

app.listen(3000, () => console.log("Listening on 3000"));
