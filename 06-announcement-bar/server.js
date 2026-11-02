// Announcement Bar: the server side of an app whose settings the merchant fills in.
//
// The merchant sets the bar's message, colour and on/off switch in the app's settings form.
// The store-side snippet (snippet.js) reads those values directly with salla.config.get(),
// so this server isn't needed to show the bar. It does two optional jobs:
//   1. keep a copy of each store's settings (from the app.settings.updated webhook), for your
//      own reports or other features;
//   2. act as the form's Validation URL: refuse a message that contains a link.
//
// Needs .env: SALLA_WEBHOOK_SECRET (Partners Portal > your app > Webhooks).
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import Database from "better-sqlite3";

if (!process.env.SALLA_WEBHOOK_SECRET) throw new Error("Missing SALLA_WEBHOOK_SECRET in .env");

const db = new Database(process.env.DB_FILE || "settings.db");
db.exec(`CREATE TABLE IF NOT EXISTS settings (
  merchant_id INTEGER PRIMARY KEY,
  json TEXT NOT NULL
)`);

const app = express();

// ---------- Webhooks: only what Salla signed ----------

// HMAC-SHA256 of the raw body with your webhook secret, sent in X-Salla-Signature.
function fromSalla(raw, signature) {
  const expected = crypto.createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET).update(raw).digest("hex");
  const a = Buffer.from(expected), b = Buffer.from(String(signature || ""));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

app.post("/webhooks/salla", express.raw({ type: "*/*" }), (req, res) => {
  if (!fromSalla(req.body, req.get("X-Salla-Signature"))) return res.status(401).json({ error: "bad_signature" });
  const event = JSON.parse(req.body.toString("utf8"));

  // Every time the merchant saves the form, Salla sends all the values.
  if (event.event === "app.settings.updated") {
    const s = event.data.settings;
    db.prepare(`INSERT INTO settings (merchant_id, json) VALUES (?, ?)
      ON CONFLICT (merchant_id) DO UPDATE SET json = excluded.json`).run(event.merchant, JSON.stringify(s));
    console.log(`Settings saved for store ${event.merchant}`, s);
  }
  if (event.event === "app.uninstalled") {
    db.prepare("DELETE FROM settings WHERE merchant_id = ?").run(event.merchant);
  }
  res.json({ ok: true });
});

// ---------- Validation URL: refuse a message with a link in it ----------

// Set this address as the Validation URL of your app's settings in the Partners Portal.
// Salla calls it when the merchant presses Save, before saving anything.
app.post("/settings/validate", express.json(), (req, res) => {
  // Salla sends { merchant, data: { ...all the form values } }
  const msg = req.body?.data?.bar_message;
  // A multi-language field arrives as { ar: "...", en: "..." }: check every language.
  const text = msg && typeof msg === "object" ? Object.values(msg).join(" ") : String(msg || "");
  if (/https?:\/\/|www\./i.test(text)) {
    // An error status blocks the save. A 200 always saves, whatever the body says.
    return res.status(422).json({
      status: 422,
      success: false,
      error: {
        code: "error",
        message: "لا يُسمح بالروابط في نص الإعلان",
        fields: { bar_message: ["لا يُسمح بالروابط في نص الإعلان"] },
      },
    });
  }
  res.json({ success: true });
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`Announcement Bar is running on http://localhost:${port}`));
