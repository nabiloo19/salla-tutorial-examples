// Win Back: finds customers who haven't ordered for QUIET_DAYS (60 by default), asks an AI model
// (Claude) to draft a short personal message for each, lets the merchant read and edit every message
// in the dashboard, and emails the approved ones with a branded email showing what they bought before.
//
// Nothing is sent without the merchant pressing Send. TEST_TO sends every email to your own address
// while you test.
//
// Needs .env: SALLA_APP_ID, SALLA_WEBHOOK_SECRET, ANTHROPIC_API_KEY, RESEND_API_KEY, FROM_EMAIL;
// optional QUIET_DAYS, TEST_TO, PORT.
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import Database from "better-sqlite3";

for (const key of ["SALLA_APP_ID", "SALLA_WEBHOOK_SECRET", "ANTHROPIC_API_KEY", "RESEND_API_KEY", "FROM_EMAIL"]) {
  if (!process.env[key]) throw new Error(`Missing ${key} in .env`);
}

const app = express();
const db = new Database(process.env.DB_FILE || "tokens.db");
db.exec(`CREATE TABLE IF NOT EXISTS stores (
  merchant_id INTEGER PRIMARY KEY,
  access_token TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  expires_at INTEGER NOT NULL
)`);

// 1. Salla signs every webhook. Check the signature on the RAW body.
function isFromSalla(rawBody, signature) {
  const expected = crypto
    .createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET)
    .update(rawBody)
    .digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature || "");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Salla posts every event to this one URL (your app's Webhook URL in the Partners Portal).
// express.raw keeps the exact bytes, because the signature is over the body as sent.
app.post("/webhooks/salla", express.raw({ type: "*/*" }), (req, res) => {
  const raw = req.body.toString("utf8");
  if (!isFromSalla(raw, req.get("X-Salla-Signature"))) {
    return res.status(401).end();
  }
  res.status(200).end(); // answer fast, then do the work

  const event = JSON.parse(raw);
  // The merchant removed the app: delete what we kept for the store.
  if (event.event === "app.uninstalled") {
    db.prepare("DELETE FROM stores WHERE merchant_id = ?").run(event.merchant);
  }
  // Easy Mode: Salla sends the store's access and refresh tokens in this event when the
  // merchant installs or reauthorizes the app. expires is in seconds.
  if (event.event === "app.store.authorize") {
    const { access_token, refresh_token, expires } = event.data;
    db.prepare(
      `INSERT INTO stores (merchant_id, access_token, refresh_token, expires_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(merchant_id) DO UPDATE SET
         access_token = excluded.access_token,
         refresh_token = excluded.refresh_token,
         expires_at = excluded.expires_at`
    ).run(event.merchant, access_token, refresh_token, expires * 1000);
    console.log(`Saved tokens for store ${event.merchant}`);
  }
});

// 2. Allow the Salla dashboard to show your page in an iframe.
app.use("/app", (req, res, next) => {
  // Only the Salla dashboard (s.salla.sa) may show this page in a frame; other sites can't embed it.
  res.setHeader("Content-Security-Policy", "frame-ancestors https://s.salla.sa");
  next();
});

// The dashboard page sends the short-lived token it got from the Embedded SDK. Salla's
// introspect endpoint says which store it belongs to (S-Source is your App ID).
// Never trust a store id that the page sends itself.
async function verifyDashboardToken(token) {
  const check = await fetch("https://api.salla.dev/exchange-authority/v1/introspect", {
    method: "POST",
    headers: { "Content-Type": "application/json", "S-Source": process.env.SALLA_APP_ID },
    body: JSON.stringify({ token }),
  });
  if (!check.ok) return null;
  const { data } = await check.json();
  return data.merchant_id;
}

function getToken(merchantId) {
  return db.prepare("SELECT access_token FROM stores WHERE merchant_id = ?").get(merchantId)?.access_token;
}

async function salla(token, path, options = {}) {
  const r = await fetch(`https://api.salla.dev/admin/v2${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json" },
  });
  const body = await r.json();
  if (!r.ok) throw new Error(`${path} ${r.status}: ${body.error?.message || ""}`);
  return body;
}

db.exec(`CREATE TABLE IF NOT EXISTS winback (
  merchant_id INTEGER NOT NULL,
  customer_id INTEGER NOT NULL,
  sent_at TEXT NOT NULL,
  PRIMARY KEY (merchant_id, customer_id)
)`);

function alreadyContacted(merchantId, customerId) {
  return !!db.prepare(`SELECT 1 FROM winback WHERE merchant_id = ? AND customer_id = ?
    AND sent_at > datetime('now', '-90 days')`).get(merchantId, customerId);
}


const QUIET_DAYS = Number(process.env.QUIET_DAYS ?? 60); // set 0 while testing on a demo store

async function quietCustomers(token) {
  const lastOrder = new Map(); // customer id -> { name, email, date, products }
  for (let page = 1; page <= 5; page++) {
    const r = await fetch(`https://api.salla.dev/admin/v2/orders?per_page=50&page=${page}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
    const { data = [], pagination } = await r.json();
    for (const o of data) {
      const c = o.customer;
      if (!c?.id) continue;
      const date = new Date(o.date.date.slice(0, 19).replace(" ", "T") + "+03:00");
      const seen = lastOrder.get(c.id);
      if (!seen || date > seen.date) {
        lastOrder.set(c.id, {
          id: c.id,
          firstName: c.first_name || "",
          email: c.email || "",
          orderId: o.id,
          date,
          products: (o.items || []).map((i) => i.name).slice(0, 3),
        });
      }
    }
    if (!pagination || page >= pagination.totalPages) break;
  }
  const cutoff = Date.now() - QUIET_DAYS * 86400000;
  return [...lastOrder.values()].filter((c) => c.email && c.date.getTime() < cutoff);
}

app.post("/api/quiet", express.json(), async (req, res) => {
  const merchantId = await verifyDashboardToken(req.body.token); // introspect → merchant_id
  if (!merchantId) return res.status(401).json({ error: "unauthorized" });
  const token = getToken(merchantId);
  if (!token) return res.status(409).json({ error: "Reinstall the app on this store." });

  const customers = (await quietCustomers(token))
    .filter((c) => !alreadyContacted(merchantId, c.id))
    .slice(0, 20);
  if (!customers.length) return res.json({ drafts: [] });

  const ai = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": process.env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: "claude-sonnet-5-5",
      max_tokens: 3000,
      system:
        "You write short, warm win-back messages in Modern Standard Arabic from a store to a past customer. " +
        "Two sentences at most. Mention what they bought before. Never promise discounts, prices or delivery times. " +
        'Answer with JSON only: [{"id": <customer id>, "message": "<text>"}]',
      messages: [{
        role: "user",
        content: JSON.stringify(customers.map((c) => ({ id: c.id, first_name: c.firstName, bought: c.products }))),
      }],
    }),
  });
  if (!ai.ok) return res.status(502).json({ error: "The AI service didn't answer. Try again." });

  const text = (await ai.json()).content?.find((c) => c.type === "text")?.text || "[]";
  let drafts;
  try {
    drafts = JSON.parse(text.slice(text.indexOf("["), text.lastIndexOf("]") + 1));
  } catch {
    return res.status(502).json({ error: "The AI answer couldn't be read. Try again." });
  }
  const byId = new Map(customers.map((c) => [c.id, c]));
  res.json({
    drafts: drafts
      .filter((d) => byId.has(d.id) && typeof d.message === "string" && d.message.trim())
      .map((d) => {
        const c = byId.get(d.id);
        return { id: d.id, firstName: c.firstName, products: c.products, days: Math.floor((Date.now() - c.date.getTime()) / 86400000), message: d.message.trim() };
      }),
  });
});

// Everything from the store or the merchant is escaped before it goes into the HTML
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

function winbackEmail(store, message, products) {
  const cards = products.map((p) => `
    <td width="33%" valign="top" style="padding:6px">
      <a href="${esc(p.url)}" style="text-decoration:none;color:#1f2937;display:block;border:1px solid #e5e7eb;border-radius:10px;overflow:hidden">
        <img src="${esc(p.thumbnail)}" alt="" width="160" style="display:block;width:100%;height:150px;object-fit:cover;background:#f1f5f4">
        <div style="padding:10px;font-size:14px;font-weight:600">${esc(p.name)}</div>
        <div style="padding:0 10px 10px;font-size:13px;color:#004d5b">${esc(p.price?.amount)} ${esc(p.price?.currency)}</div>
      </a>
    </td>`).join("");
  return `<!doctype html>
<html dir="rtl" lang="ar"><body style="margin:0;background:#f8f8f8;font-family:Tahoma,Arial,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8f8f8;padding:24px 0"><tr><td align="center">
    <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#fff;border-radius:12px;overflow:hidden">
      <tr><td align="center" style="padding:28px 24px 8px">
        ${store.avatar ? `<img src="${esc(store.avatar)}" alt="${esc(store.name)}" width="72" height="72" style="border-radius:50%;display:block">` : ""}
        <div style="margin-top:10px;font-size:18px;font-weight:700;color:#004d5b">${esc(store.name)}</div>
      </td></tr>
      <tr><td style="padding:16px 32px;font-size:16px;line-height:1.9;color:#1f2937;text-align:right">${esc(message).replace(/\n/g, "<br>")}</td></tr>
      ${products.length ? `<tr><td style="padding:0 26px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${cards}</tr></table></td></tr>` : ""}
      <tr><td align="center" style="padding:24px">
        <a href="${esc(store.domain)}" style="display:inline-block;background:#004d5b;color:#fff;text-decoration:none;font-weight:700;padding:12px 32px;border-radius:8px">تسوّق الآن</a>
      </td></tr>
      <tr><td align="center" style="padding:16px 24px 24px;font-size:12px;color:#6b7280;border-top:1px solid #e5e7eb">
        وصلتك هذه الرسالة لأنك تسوّقت من ${esc(store.name)}. لا تريد رسائل أخرى؟ رُدّ على هذه الرسالة وسنتوقف.
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`;
}

app.post("/api/send", express.json(), async (req, res) => {
  const merchantId = await verifyDashboardToken(req.body.token);
  if (!merchantId) return res.status(401).json({ error: "unauthorized" });
  const token = getToken(merchantId);
  if (!token) return res.status(409).json({ error: "Reinstall the app on this store." });

  const quiet = new Map((await quietCustomers(token)).map((c) => [c.id, c]));
  const store = (await (await fetch("https://api.salla.dev/admin/v2/store/info", {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
  })).json()).data;

  let sent = 0;
  for (const { id, message } of (req.body.messages || []).slice(0, 20)) {
    const customer = quiet.get(id);
    // While testing, TEST_TO sends every email to you instead of the customer.
    const to = process.env.TEST_TO || customer?.email;
    if (!to || alreadyContacted(merchantId, id) || !String(message || "").trim()) continue;

    // The products from their last order, with links, photos and prices
    const items = (await (await fetch(`https://api.salla.dev/admin/v2/orders/items?order_id=${customer.orderId}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    })).json()).data || [];
    const products = items.map((i) => i.product).filter((p) => p?.url).slice(0, 3);

    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.FROM_EMAIL,
        to,
        subject: `نفتقدك في ${store.name}`,
        html: winbackEmail(store, String(message).slice(0, 1000), products),
        text: `${String(message).slice(0, 1000)}\n\n${products.map((p) => `${p.name}: ${p.url}`).join("\n")}\n\n${store.domain}`,
      }),
    });
    if (!r.ok) continue;
    db.prepare(`INSERT INTO winback VALUES (?, ?, datetime('now'))
      ON CONFLICT(merchant_id, customer_id) DO UPDATE SET sent_at = excluded.sent_at`).run(merchantId, id);
    sent++;
  }
  res.json({ sent });
});

app.get("/app", (req, res) => {
  res.sendFile(new URL("./app.html", import.meta.url).pathname);
});

// A failed Merchant API call answers with JSON, so the page can show it.
app.use((err, req, res, next) => {
  console.error(err.message);
  res.status(502).json({ error: "Salla didn't answer. Try again." });
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`Win Back is running on http://localhost:${port}`));
