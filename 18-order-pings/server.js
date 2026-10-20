import "dotenv/config";
import express from "express";
import crypto from "node:crypto";

const app = express();
const seen = new Set(); // use a database table in production

function fromSalla(raw, signature) {
  const expected = crypto.createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET).update(raw).digest("hex");
  const a = Buffer.from(expected), b = Buffer.from(signature || "");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

app.post("/webhooks/salla", express.raw({ type: "*/*" }), (req, res) => {
  if (!fromSalla(req.body, req.get("X-Salla-Signature"))) return res.status(401).end();
  res.status(200).end();                                      // answer first

  const evt = JSON.parse(req.body.toString("utf8"));
  if (evt.event !== "order.created") return;

  const key = crypto.createHash("sha256").update(req.body).digest("hex");
  if (seen.has(key)) return;                                  // retry of an event we handled
  seen.add(key);

  notify(evt.data).catch((err) => console.error("Telegram failed:", err.message));
});

// Telegram reads the message as HTML, so escape anything that comes from the store
const esc = (v) => String(v ?? "").replace(/[&<>]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[ch]);

async function notify(order) {
  const total = order.amounts?.total;
  const customer = [order.customer?.first_name, order.customer?.last_name].filter(Boolean).join(" ");
  const city = order.shipping?.address?.city || order.customer?.city || "";
  const items = Array.isArray(order.items) ? order.items : [];

  const lines = [
    `🛒 <b>طلب جديد #${esc(order.reference_id ?? order.id)}</b>`,
    total ? `💰 <b>${esc(total.amount)} ${esc(total.currency)}</b>` : "",
    customer || city ? `👤 ${esc(customer)}${customer && city ? " · " : ""}${esc(city)}` : "",
    "",
    ...items.slice(0, 5).map((i) => `• ${esc(i.name)} × ${esc(i.quantity)}`),
    items.length > 5 ? `• +${items.length - 5} منتجات أخرى` : "",
  ].filter((line, i, all) => line !== "" || (i > 0 && all[i - 1] !== ""));

  const body = { chat_id: process.env.TELEGRAM_CHAT_ID, text: lines.join("\n").trim(), parse_mode: "HTML" };
  if (order.urls?.admin) {
    body.reply_markup = { inline_keyboard: [[{ text: "فتح الطلب في سلة", url: order.urls.admin }]] };
  }

  const r = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
}

app.listen(3000, () => console.log("Listening on 3000"));
