import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import { applyProductEvent, productsFor } from "./catalog.js";

const app = express();

function fromSalla(raw, signature) {
  const expected = crypto.createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET).update(raw).digest("hex");
  const a = Buffer.from(expected), b = Buffer.from(signature || "");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

app.post("/webhooks/salla", express.raw({ type: "*/*" }), (req, res) => {
  if (!fromSalla(req.body, req.get("X-Salla-Signature"))) return res.status(401).end();
  res.status(200).end();

  const evt = JSON.parse(req.body.toString("utf8"));
  if (evt.event.startsWith("product.")) applyProductEvent(evt);
});

app.get("/catalog/:merchant", (req, res) => res.json(productsFor(req.params.merchant)));

app.listen(3000, () => console.log("Listening on 3000"));
