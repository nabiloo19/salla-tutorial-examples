// Catalog Sync: keeps a copy of a store's products up to date from Salla's product events.
//
// Salla sends product.* events to /webhooks/salla; catalog.js applies each one to the copy.
// GET /catalog/:merchant shows the current copy (in memory here; use your own database).
//
// Needs .env: SALLA_WEBHOOK_SECRET (Partners Portal > your app > Webhooks).
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import { applyProductEvent, productsFor } from "./catalog.js";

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
  if (evt.event.startsWith("product.")) applyProductEvent(evt);
});

app.get("/catalog/:merchant", (req, res) => res.json(productsFor(req.params.merchant)));

app.listen(3000, () => console.log("Listening on 3000"));
