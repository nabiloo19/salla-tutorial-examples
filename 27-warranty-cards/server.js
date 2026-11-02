// Warranty Cards: every completed order of a covered product gets a digital warranty card. The
// customer opens it from an email, sees how long is left and files a claim from the card; the
// merchant handles claims inside the Salla dashboard (repair, replace or reject, with a reply).
//
// How it works:
//   1. App Functions on order.completed (functions/forward-purchase.ts) and order.refunded
//      (functions/forward-refund.ts) send the order's covered items here, signed with the store's
//      sync_secret. A refund voids the cards.
//   2. We make a card per item with an unguessable link (card.html) and email it with Resend.
//   3. The dashboard page (app.html) lists cards and claims.
//
// Needs .env: SALLA_APP_ID, SALLA_WEBHOOK_SECRET, PUBLIC_URL (your server's address, used in the card
// links), RESEND_API_KEY, MAIL_FROM; optional MAIL_TEST_TO, PORT, DB_FILE.
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import Database from "better-sqlite3";

for (const key of ["SALLA_APP_ID", "SALLA_WEBHOOK_SECRET", "PUBLIC_URL"]) {
  if (!process.env[key]) throw new Error(`Missing ${key} in .env`);
}

const app = express();
const db = new Database(process.env.DB_FILE || "warranty.db");
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS stores (
  merchant_id INTEGER PRIMARY KEY, secret TEXT NOT NULL, access_token TEXT, store_name TEXT
);
CREATE TABLE IF NOT EXISTS warranties (
  code TEXT PRIMARY KEY,
  merchant_id INTEGER NOT NULL, order_id TEXT NOT NULL, product_id INTEGER NOT NULL,
  product_name TEXT NOT NULL, image TEXT NOT NULL, url TEXT NOT NULL, quantity INTEGER NOT NULL,
  first_name TEXT NOT NULL, email TEXT NOT NULL,
  starts_at TEXT NOT NULL, ends_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'void')),
  UNIQUE (merchant_id, order_id, product_id)
);
CREATE TABLE IF NOT EXISTS claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL REFERENCES warranties(code), merchant_id INTEGER NOT NULL,
  problem TEXT NOT NULL, phone TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'approved', 'rejected')),
  resolution TEXT, reply TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), decided_at TEXT
)`);

const same = (a, b) => {
  const x = Buffer.from(String(a || "")), y = Buffer.from(String(b || ""));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// ---------- 1. Install: give every store its own secret, saved in the hidden "sync_secret" setting ----------

function secretFor(merchantId) {
  let row = db.prepare("SELECT secret FROM stores WHERE merchant_id = ?").get(merchantId);
  if (!row) {
    row = { secret: crypto.randomBytes(32).toString("hex") };
    db.prepare("INSERT INTO stores (merchant_id, secret) VALUES (?, ?)").run(merchantId, row.secret);
  }
  return row.secret;
}

async function sallaApi(accessToken, method, path, body) {
  const res = await fetch("https://api.salla.dev/admin/v2" + path, {
    method,
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json", "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`Salla API ${path} answered ${res.status}`);
  return res.json();
}

async function setUpStore(merchantId, accessToken) {
  // Saving app settings replaces every value, so read them first and send them all back.
  const path = `/apps/${process.env.SALLA_APP_ID}/settings`;
  const current = await sallaApi(accessToken, "GET", path).catch(() => null);
  await sallaApi(accessToken, "POST", path, { ...(current?.data?.settings || {}), sync_secret: secretFor(merchantId) });
  // The store's name goes on every warranty card.
  const store = await sallaApi(accessToken, "GET", "/store/info").catch(() => null);
  db.prepare("UPDATE stores SET store_name = ? WHERE merchant_id = ?").run(String(store?.data?.name || ""), merchantId);
}

// Salla posts every event to this one URL (your app's Webhook URL in the Partners Portal).
// express.raw keeps the exact bytes, because the signature is over the body as sent.
app.post("/webhooks/salla", express.raw({ type: "*/*" }), (req, res) => {
  const expected = crypto.createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET).update(req.body).digest("hex");
  if (!same(expected, req.get("X-Salla-Signature"))) return res.status(401).json({ error: "bad_signature" });
  res.json({ ok: true });

  const event = JSON.parse(req.body.toString("utf8"));
  const merchantId = event.merchant;
  // Easy Mode: Salla sends the store's access and refresh tokens in this event when the
  // merchant installs or reauthorizes the app. expires is in seconds.
  if (event.event === "app.store.authorize") {
    secretFor(merchantId);
    db.prepare("UPDATE stores SET access_token = ? WHERE merchant_id = ?").run(event.data.access_token, merchantId);
    setUpStore(merchantId, event.data.access_token).catch((err) => console.error("Setup failed for", merchantId, err.message));
  }
  // If the merchant saves the settings form, put the secret back when it was changed or cleared.
  if (event.event === "app.settings.updated" && event.data?.settings?.sync_secret !== secretFor(merchantId)) {
    const token = db.prepare("SELECT access_token FROM stores WHERE merchant_id = ?").get(merchantId)?.access_token;
    if (token) setUpStore(merchantId, token).catch((err) => console.error("Setup failed for", merchantId, err.message));
  }
  // The merchant removed the app: delete what we kept for the store.
  if (event.event === "app.uninstalled") {
    for (const table of ["claims", "warranties", "stores"]) {
      db.prepare(`DELETE FROM ${table} WHERE merchant_id = ?`).run(merchantId);
    }
  }
});

// ---------- 2. The App Functions: purchases make cards, refunds void them ----------

function fromFunction(req, res, next) {
  const merchantId = Number(req.body?.merchant_id);
  const row = db.prepare("SELECT secret FROM stores WHERE merchant_id = ?").get(merchantId);
  const got = String(req.get("Authorization") || "").replace(/^Bearer /, "");
  if (!row || !same(got, row.secret)) return res.status(401).json({ ok: false });
  req.merchantId = merchantId;
  next();
}

const addMonths = (date, months) => {
  const d = new Date(date);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString();
};

app.post("/salla/purchases", express.json(), fromFunction, async (req, res) => {
  const p = req.body;
  const items = Array.isArray(p.items) ? p.items.slice(0, 50) : [];
  if (!p.order_id || items.length === 0) return res.status(422).json({ ok: false });

  const months = Math.min(60, Math.max(1, Number(p.months) || 12));
  const now = new Date().toISOString();
  const insert = db.prepare(`INSERT OR IGNORE INTO warranties
    (code, merchant_id, order_id, product_id, product_name, image, url, quantity, first_name, email, starts_at, ends_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const created = [];
  for (const item of items) {
    // One card per product in the order. The same order sent twice makes no new cards.
    const code = crypto.randomBytes(9).toString("base64url"); // 12 characters nobody can guess
    const { changes } = insert.run(code, req.merchantId, String(p.order_id), Number(item.product_id) || 0,
      String(item.name || "").slice(0, 120), String(item.image || ""), String(item.url || ""),
      Math.max(1, Number(item.quantity) || 1), String(p.customer?.first_name || "").slice(0, 40),
      String(p.customer?.email || "").slice(0, 120), now, addMonths(now, months));
    if (changes === 1) created.push(code);
  }
  res.json({ ok: true, created: created.length }); // answer fast: the function is waiting

  if (created.length > 0) sendCards(req.merchantId, created).catch((err) => console.error("Email failed:", err.message));
});

app.post("/salla/refunds", express.json(), fromFunction, (req, res) => {
  const r = req.body;
  if (!r.order_id) return res.status(422).json({ ok: false });
  const ids = Array.isArray(r.product_ids) ? r.product_ids.map(Number).filter(Boolean) : [];
  // No product list means the whole order was refunded.
  const sql = `UPDATE warranties SET status = 'void' WHERE merchant_id = ? AND order_id = ? AND status = 'active'` +
    (ids.length ? ` AND product_id IN (${ids.map(() => "?").join(",")})` : "");
  const { changes } = db.prepare(sql).run(req.merchantId, String(r.order_id), ...ids);
  res.json({ ok: true, voided: changes });
});

// ---------- 3. Email each new card to the buyer (optional) ----------

const cardUrl = (code) => `${process.env.PUBLIC_URL}/w/${code}`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function sendCards(merchantId, codes) {
  if (!process.env.RESEND_API_KEY || !process.env.MAIL_FROM) return; // no email set up: the merchant shares links from the dashboard
  const store = db.prepare("SELECT store_name FROM stores WHERE merchant_id = ?").get(merchantId)?.store_name || "";
  const cards = codes.map((c) => db.prepare("SELECT * FROM warranties WHERE code = ?").get(c));
  const to = cards[0].email;
  if (!to) return;
  const rows = cards.map((w) => `<tr><td style="padding:12px 0;border-bottom:1px solid #eee">
    <b>${esc(w.product_name)}</b><br><span style="color:#666">حتى ${esc(w.ends_at.slice(0, 10))}</span></td>
    <td style="padding:12px 0;border-bottom:1px solid #eee;text-align:left"><a href="${cardUrl(w.code)}"
    style="background:#004d5b;color:#fff;padding:8px 14px;border-radius:8px;text-decoration:none">بطاقة الضمان</a></td></tr>`).join("");
  const html = `<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;max-width:520px;margin:auto;color:#1f2a2c">
    <h2 style="margin:0 0 4px">بطاقة ضمانك من ${esc(store)}</h2>
    <p style="color:#666;margin:0 0 16px">أهلًا ${esc(cards[0].first_name || "")}، احتفظ بهذه الرسالة. منها تقدم طلب الضمان إذا احتجت.</p>
    <table style="width:100%;border-collapse:collapse">${rows}</table></div>`;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: process.env.MAIL_FROM, to: process.env.MAIL_TEST_TO || to, subject: `بطاقة الضمان من ${store}`, html }),
  });
  if (!res.ok) throw new Error(`Resend answered ${res.status}`);
}

// ---------- 4. The card page: anyone with the link sees the card and can file a claim ----------

function cardView(code) {
  const w = db.prepare(`SELECT w.*, s.store_name FROM warranties w JOIN stores s ON s.merchant_id = w.merchant_id WHERE w.code = ?`).get(code);
  if (!w) return null;
  const claims = db.prepare("SELECT id, problem, status, resolution, reply, created_at, decided_at FROM claims WHERE code = ? ORDER BY id DESC").all(code);
  const state = w.status === "void" ? "void" : new Date(w.ends_at) < new Date() ? "expired" : "active";
  return {
    store: w.store_name, product: { name: w.product_name, image: w.image, url: w.url, quantity: w.quantity },
    owner: w.first_name, order_id: w.order_id, starts_at: w.starts_at, ends_at: w.ends_at, state, claims,
  };
}

app.get("/w/:code", (req, res) => res.sendFile(new URL("./card.html", import.meta.url).pathname));

app.get("/api/cards/:code", (req, res) => {
  const view = cardView(req.params.code);
  if (!view) return res.status(404).json({ error: "not_found" });
  res.json(view);
});

app.post("/api/cards/:code/claims", express.json(), (req, res) => {
  const view = cardView(req.params.code);
  if (!view) return res.status(404).json({ error: "not_found" });
  if (view.state !== "active") return res.status(409).json({ error: view.state }); // expired or refunded
  if (view.claims.some((c) => c.status === "open")) return res.status(409).json({ error: "claim_open" });
  if (view.claims.length >= 5) return res.status(429).json({ error: "too_many_claims" });

  const problem = String(req.body?.problem || "").trim();
  const phone = String(req.body?.phone || "").replace(/[^\d+]/g, "");
  if (problem.length < 10 || problem.length > 1000) return res.status(422).json({ error: "problem" });
  if (phone.length < 9 || phone.length > 15) return res.status(422).json({ error: "phone" });

  const w = db.prepare("SELECT merchant_id FROM warranties WHERE code = ?").get(req.params.code);
  db.prepare("INSERT INTO claims (code, merchant_id, problem, phone) VALUES (?, ?, ?, ?)").run(req.params.code, w.merchant_id, problem, phone);
  res.status(201).json(cardView(req.params.code));
});

// ---------- 5. The merchant's page inside the Salla dashboard ----------

// The store comes from Salla's answer about the dashboard token, never from the browser.
async function merchantFrom(req) {
  const token = String(req.get("Authorization") || "").replace(/^Bearer /, "");
  if (!token) return null;
  const check = await fetch("https://api.salla.dev/exchange-authority/v1/introspect", {
    method: "POST",
    headers: { "Content-Type": "application/json", "S-Source": process.env.SALLA_APP_ID },
    body: JSON.stringify({ token }),
  }).catch(() => null);
  if (!check?.ok) return null;
  return (await check.json()).data?.merchant_id ?? null;
}

app.get("/api/dashboard", async (req, res) => {
  const merchantId = await merchantFrom(req);
  if (!merchantId) return res.status(401).json({ error: "unauthorized" });
  const claims = db.prepare(`SELECT c.*, w.product_name, w.image, w.first_name, w.order_id, w.ends_at
    FROM claims c JOIN warranties w ON w.code = c.code WHERE c.merchant_id = ?
    ORDER BY c.status = 'open' DESC, c.id DESC LIMIT 100`).all(merchantId);
  const warranties = db.prepare(`SELECT code, order_id, product_name, image, first_name, starts_at, ends_at, status
    FROM warranties WHERE merchant_id = ? ORDER BY starts_at DESC LIMIT 200`).all(merchantId)
    .map((w) => ({ ...w, link: cardUrl(w.code) }));
  res.json({ claims, warranties });
});

app.post("/api/claims/:id", express.json(), async (req, res) => {
  const merchantId = await merchantFrom(req);
  if (!merchantId) return res.status(401).json({ error: "unauthorized" });
  const { decision, resolution, reply } = req.body || {};
  if (!["approved", "rejected"].includes(decision)) return res.status(422).json({ error: "decision" });
  if (decision === "approved" && !["repair", "replace"].includes(resolution)) return res.status(422).json({ error: "resolution" });
  // "AND merchant_id = ?" keeps every store to its own claims.
  const { changes } = db.prepare(`UPDATE claims SET status = ?, resolution = ?, reply = ?, decided_at = datetime('now')
    WHERE id = ? AND merchant_id = ? AND status = 'open'`)
    .run(decision, decision === "approved" ? resolution : null, String(reply || "").slice(0, 500), Number(req.params.id), merchantId);
  if (changes === 0) return res.status(404).json({ error: "not_found" });
  res.json({ ok: true });
});

app.get("/app", (req, res) => {
  // Only the Salla dashboard (s.salla.sa) may show this page in a frame; other sites can't embed it.
  res.setHeader("Content-Security-Policy", "frame-ancestors https://s.salla.sa");
  res.sendFile(new URL("./app.html", import.meta.url).pathname);
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`Warranty Cards is running on http://localhost:${port}`));
