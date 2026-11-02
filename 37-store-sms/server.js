// A sandbox SMS provider. It answers like a real provider's "send message"
// endpoint, but nothing leaves your machine: each message lands in a phone-style
// inbox at http://localhost:3000 and in previews/last-sms.txt.
// Use it while you build: point the function's PROVIDER_URL at this server's /v1/messages, then
// swap in your real provider's endpoint. Needs .env: SANDBOX_API_KEY (the key the function sends).
import "dotenv/config";
import express from "express";
import Database from "better-sqlite3";
import crypto from "node:crypto";
import fs from "node:fs";

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.SANDBOX_API_KEY;
if (!API_KEY) {
  console.error("Set SANDBOX_API_KEY in .env first");
  process.exit(1);
}

const db = new Database("sandbox.db");
db.exec(`CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sender TEXT NOT NULL,
  recipient TEXT NOT NULL,
  text TEXT NOT NULL,
  encoding TEXT NOT NULL,
  parts INTEGER NOT NULL,
  received_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
fs.mkdirSync("previews", { recursive: true });

// SMS parts: plain Latin text fits 160 characters (153 per part when split).
// Anything else, Arabic included, is sent as Unicode: 70 characters (67 per part).
const GSM = "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM_EXTRA = "^{}\\[~]|€";
function measure(text) {
  let length = 0;
  for (const ch of text) {
    if (GSM.includes(ch)) length += 1;
    else if (GSM_EXTRA.includes(ch)) length += 2;
    else {
      const parts = text.length <= 70 ? 1 : Math.ceil(text.length / 67);
      return { encoding: "Unicode", length: text.length, parts };
    }
  }
  return { encoding: "GSM-7", length, parts: length <= 160 ? 1 : Math.ceil(length / 153) };
}

function sameKey(given) {
  const a = Buffer.from(String(given));
  const b = Buffer.from(API_KEY);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const app = express();
app.use(express.json({ limit: "20kb" }));

app.post("/v1/messages", (req, res) => {
  const key = (req.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!sameKey(key)) return res.status(401).json({ error: "invalid_api_key" });

  const { from, to, text } = req.body || {};
  if (typeof from !== "string" || from.length < 1 || from.length > 11) {
    return res.status(422).json({ error: "invalid_sender" });
  }
  if (typeof to !== "string" || !/^(\+|00)?\d{8,15}$/.test(to)) {
    return res.status(422).json({ error: "invalid_number" });
  }
  if (typeof text !== "string" || !text.trim()) {
    return res.status(422).json({ error: "empty_text" });
  }

  const m = measure(text);
  const { lastInsertRowid } = db
    .prepare("INSERT INTO messages (sender, recipient, text, encoding, parts) VALUES (?, ?, ?, ?, ?)")
    .run(from, to, text, m.encoding, m.parts);

  fs.writeFileSync(
    "previews/last-sms.txt",
    `From: ${from}\nTo: ${to}\nEncoding: ${m.encoding}, ${m.length} characters, ${m.parts} part(s)\n\n${text}\n`
  );
  fs.writeFileSync("previews/inbox.html", renderInbox());

  // Log the id and the size only, never the number or the text
  console.log(`message ${lastInsertRowid}: ${m.encoding}, ${m.parts} part(s)`);
  res.status(201).json({ id: Number(lastInsertRowid), status: "accepted", encoding: m.encoding, parts: m.parts });
});

app.get("/", (req, res) => res.type("html").send(renderInbox()));

const escape = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const mask = (n) => n.slice(0, 6) + "•••" + n.slice(-2);

function renderInbox() {
  const rows = db.prepare("SELECT * FROM messages ORDER BY id DESC LIMIT 50").all();
  const totalParts = rows.reduce((sum, r) => sum + r.parts, 0);
  const bubbles = rows
    .map(
      (r) => `<article class="msg">
      <header><b>${escape(r.sender)}</b><span dir="ltr">${escape(mask(r.recipient))}</span></header>
      <p dir="auto">${escape(r.text).replace(/\n/g, "<br>")}</p>
      <footer><span class="chip ${r.parts > 1 ? "warn" : ""}">${r.parts === 1 ? "رسالة واحدة" : `${r.parts} أجزاء`}</span>
      <span class="chip">${r.encoding === "Unicode" ? "يونيكود" : "لاتيني"}</span>
      <time dir="ltr">${escape(r.received_at)} UTC</time></footer>
    </article>`
    )
    .join("");

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="5">
<title>صندوق الرسائل التجريبي</title>
<style>
  :root { --primary:#004d5b; --accent:#baefe3; --warn:#d97706; --bg:#f8f8f8; --surface:#fff;
    --border:#e5e7eb; --text:#1f2937; --muted:#6b7280; --bubble:#eef7f5; }
  @media (prefers-color-scheme: dark) { :root { --primary:#baefe3; --bg:#1d1e20; --surface:#26282b;
    --border:#3a3d42; --text:#f3f4f6; --muted:#9ca3af; --bubble:#2f3a38; } }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--text);
    font:15px/1.6 "IBM Plex Sans Arabic", system-ui, sans-serif; }
  .phone { max-width:420px; margin:24px auto; background:var(--surface); border:1px solid var(--border);
    border-radius:28px; overflow:hidden; }
  .top { background:var(--primary); color:var(--bg); padding:20px 20px 16px; }
  .top h1 { margin:0; font-size:18px; }
  .top p { margin:4px 0 0; font-size:13px; opacity:.85; }
  .list { padding:16px; display:grid; gap:12px; }
  .msg { background:var(--bubble); border-radius:16px 16px 4px 16px; padding:12px 14px; }
  .msg header { display:flex; justify-content:space-between; gap:8px; font-size:13px; color:var(--muted); }
  .msg header b { color:var(--primary); }
  .msg p { margin:6px 0 8px; white-space:normal; overflow-wrap:anywhere; }
  .msg footer { display:flex; flex-wrap:wrap; gap:6px; align-items:center; font-size:12px; color:var(--muted); }
  .chip { border:1px solid var(--border); border-radius:999px; padding:1px 8px; }
  .chip.warn { color:var(--warn); border-color:var(--warn); }
  time { margin-inline-start:auto; }
  .empty { text-align:center; color:var(--muted); padding:48px 16px; }
</style>
</head>
<body>
<main class="phone">
  <div class="top">
    <h1>صندوق الرسائل التجريبي</h1>
    <p>الرسائل: ${rows.length}، الأجزاء: ${totalParts}. لا يصل شيء إلى أي هاتف.</p>
  </div>
  <section class="list">${bubbles || '<p class="empty">لا توجد رسائل بعد. شغّل المعاينة في محرر الدوال.</p>'}</section>
</main>
</body>
</html>`;
}

app.listen(PORT, () => console.log(`Sandbox SMS provider on http://localhost:${PORT}`));
