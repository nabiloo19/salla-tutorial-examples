// Order Pings: a Telegram message for every new order in a Salla store.
//
// Salla sends order.created to /webhooks/salla. We check it's really from Salla, answer at once,
// then send the order's number, total, customer and items to a Telegram chat.
//
// Needs .env: SALLA_WEBHOOK_SECRET (Partners Portal > your app > Webhooks), TELEGRAM_BOT_TOKEN (from @BotFather)
// and TELEGRAM_CHAT_ID (the chat that gets the messages).
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";

const app = express();
// Salla can deliver the same event more than once. We remember each delivery we handled.
const seen = new Set(); // use a database table in production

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
  res.status(200).end();                                      // answer first

  const evt = JSON.parse(req.body.toString("utf8"));
  if (evt.event !== "order.created") return;

  // A retry carries the exact same body, so a hash of it identifies the delivery.
  const key = crypto.createHash("sha256").update(req.body).digest("hex");
  if (seen.has(key)) return;                                  // retry of an event we handled
  seen.add(key);

  notify(evt.data).catch((err) => console.error("Telegram failed:", err.message));
});

// Telegram reads the message as HTML, so escape anything that comes from the store
const esc = (v) => String(v ?? "").replace(/[&<>]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[ch]);

// Builds the message from the order.created payload and sends it with Telegram's Bot API.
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
  // urls.admin is the order's page in the merchant's dashboard: one tap opens it.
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
