import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import { applyOrderEvent, historyFor } from "./orders.js";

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
  if (evt.event.startsWith("order.")) {
    applyOrderEvent(evt).catch((err) => console.error("order event failed:", err.message));
  }
});

app.get("/orders/:merchant/:id/history", (req, res) =>
  res.json(historyFor(req.params.merchant, req.params.id)));

app.listen(3000, () => console.log("Listening on 3000"));
