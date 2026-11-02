// WhatsApp Confirm: the server side. It keeps the merchant's message inbox:
//   1. Salla's webhooks: the app's sending mode (preview or live) from the app settings.
//   2. /inbox: the App Function (function.ts) reports each message here, signed with FUNCTION_KEY.
//   3. The dashboard page (public/app.html) shows today's messages and counts, behind Salla's
//      embedded token check.
// The merchant's Meta token stays in Salla's app settings and never reaches this server.
// Needs .env: SALLA_APP_ID, SALLA_WEBHOOK_SECRET and FUNCTION_KEY (a long random string,
// also pasted into function.ts).
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import Database from "better-sqlite3";

const app = express();
const db = new Database("whatsapp.db");
db.exec(`
CREATE TABLE IF NOT EXISTS stores (
  merchant_id INTEGER PRIMARY KEY,
  mode TEXT NOT NULL DEFAULT 'preview'
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  merchant_id INTEGER NOT NULL,
  mode TEXT NOT NULL,
  type TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  recipients TEXT NOT NULL,
  content TEXT,
  sent INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS messages_by_store ON messages (merchant_id, id)`);

const KEEP = 200; // newest messages kept per store

// 1. Webhooks from Salla: verify the signature on the raw body first.
function fromSalla(raw, signature) {
  const expected = crypto.createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET).update(raw).digest("hex");
  const a = Buffer.from(expected), b = Buffer.from(signature || "");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

app.post("/webhooks/salla", express.raw({ type: "*/*" }), (req, res) => {
  if (!fromSalla(req.body, req.get("X-Salla-Signature"))) return res.status(401).end();
  const event = JSON.parse(req.body.toString("utf8"));
  const merchant = event.merchant;

  if (event.event === "app.store.authorize") {
    // This app never calls the Admin API, so it does not keep the access token.
    db.prepare("INSERT OR IGNORE INTO stores (merchant_id) VALUES (?)").run(merchant);
  }

  if (event.event === "app.settings.updated") {
    // Keep only what the page needs: the sending mode. The Meta token stays in Salla.
    const mode = event.data?.settings?.wa_mode === "live" ? "live" : "preview";
    db.prepare(`INSERT INTO stores (merchant_id, mode) VALUES (?, ?)
      ON CONFLICT(merchant_id) DO UPDATE SET mode = excluded.mode`).run(merchant, mode);
  }

  if (event.event === "app.uninstalled") {
    db.prepare("DELETE FROM messages WHERE merchant_id = ?").run(merchant);
    db.prepare("DELETE FROM stores WHERE merchant_id = ?").run(merchant);
  }

  res.status(200).end();
});

// 2. The App Function reports every message here: the full text in preview mode,
//    only counts in live mode.
function fromFunction(header) {
  const a = Buffer.from(header || ""), b = Buffer.from(`Bearer ${process.env.FUNCTION_KEY}`);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

app.post("/inbox", express.json({ limit: "64kb" }), (req, res) => {
  if (!fromFunction(req.get("Authorization"))) return res.status(401).json({ ok: false });
  const m = req.body;
  const merchantId = Number(m.merchant);
  if (!merchantId || typeof m.type !== "string") return res.status(400).json({ ok: false });

  db.prepare(`INSERT INTO messages (merchant_id, mode, type, entity_type, entity_id, recipients, content, sent, failed)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    merchantId,
    m.mode === "live" ? "live" : "preview",
    m.type.slice(0, 64),
    m.entity?.type ? String(m.entity.type).slice(0, 32) : null,
    m.entity?.id != null ? String(m.entity.id).slice(0, 32) : null,
    JSON.stringify(Array.isArray(m.to) ? m.to.slice(0, 10).map(String) : []),
    m.mode === "live" ? null : String(m.content ?? "").slice(0, 4000), // live messages: no text kept
    Number(m.sent) || 0,
    Number(m.failed) || 0,
  );
  db.prepare(`DELETE FROM messages WHERE merchant_id = ? AND id NOT IN
    (SELECT id FROM messages WHERE merchant_id = ? ORDER BY id DESC LIMIT ${KEEP})`).run(merchantId, merchantId);

  res.json({ ok: true }); // App Functions need a JSON body back
});

// 3. The dashboard page and its API, behind the dashboard token check.
// Salla's introspect endpoint says which store the page's embedded token belongs to. S-Source is your App ID.
async function verifyDashboardToken(token) {
  if (!token) return null;
  const check = await fetch("https://api.salla.dev/exchange-authority/v1/introspect", {
    method: "POST",
    headers: { "Content-Type": "application/json", "S-Source": process.env.SALLA_APP_ID },
    body: JSON.stringify({ token }),
  });
  if (!check.ok) return null;
  return (await check.json()).data?.merchant_id ?? null;
}

app.post("/api/inbox", express.json(), async (req, res) => {
  const merchantId = await verifyDashboardToken(req.body.token);
  if (!merchantId) return res.status(401).end();

  if (req.body.clear) {
    db.prepare("DELETE FROM messages WHERE merchant_id = ? AND mode = 'preview'").run(merchantId);
  }
  const mode = db.prepare("SELECT mode FROM stores WHERE merchant_id = ?").get(merchantId)?.mode ?? "preview";
  const today = db.prepare(`SELECT
      COUNT(*) AS messages,
      COALESCE(SUM(sent), 0) AS sent,
      COALESCE(SUM(failed), 0) AS failed
    FROM messages WHERE merchant_id = ? AND created_at >= date('now')`).get(merchantId);
  const messages = db.prepare(`SELECT id, mode, type, entity_type, entity_id, recipients, content, sent, failed, created_at
    FROM messages WHERE merchant_id = ? ORDER BY id DESC LIMIT 50`).all(merchantId)
    .map((m) => ({ ...m, recipients: JSON.parse(m.recipients) }));

  res.json({ mode, today, messages });
});

app.use("/app", (req, res, next) => {
  res.setHeader("Content-Security-Policy", "frame-ancestors https://s.salla.sa");
  next();
});
app.get("/app", (req, res) => res.sendFile(new URL("./public/app.html", import.meta.url).pathname));

const port = Number(process.env.PORT) || 3000;
app.listen(port, (err) => {
  if (err) throw err;
  console.log(`WhatsApp confirmations running on port ${port}`);
});
