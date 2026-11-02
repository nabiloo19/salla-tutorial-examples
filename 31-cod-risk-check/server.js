// COD Risk Check: flags risky cash-on-delivery orders before the merchant ships them.
// The lesson is the two parts of Salla billing that need your own code:
//   - add-ons that renew when your app says so (we track each period and renew it on time),
//   - Pay As You Go: each check uses balance, and we stop when it runs out.
// Get either wrong and a merchant loses what they paid for, or uses what they didn't.
//
// simulate-addon.mjs sends a signed add-on purchase to this server while you test.
// Needs .env: SALLA_APP_ID, SALLA_CLIENT_ID, SALLA_CLIENT_SECRET, SALLA_WEBHOOK_SECRET; optional PORT, DEMO_CHECKS.
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import Database from "better-sqlite3";

const API = "https://api.salla.dev/admin/v2";
const ADDON_SLUG = "blocklist-monthly"; // the add-on slug you set in Pricing
const HIGH_AMOUNT = 1000; // orders at or above this total (SAR) look riskier
const GRACE_DAYS = 3; // how long a failed renewal keeps the add-on on
const LOW_BALANCE = 10; // warn the merchant when this few checks are left
const DEMO_CHECKS = Number(process.env.DEMO_CHECKS || 0); // free checks for a store with no plan (your demo store)

const app = express();
const db = new Database("cod-risk.db");
db.exec(`
CREATE TABLE IF NOT EXISTS stores (
  merchant_id INTEGER PRIMARY KEY,
  access_token TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS wallet (
  merchant_id INTEGER PRIMARY KEY,
  balance INTEGER NOT NULL DEFAULT 0,  -- checks left, as we count them
  synced INTEGER NOT NULL DEFAULT 0,   -- the last balance Salla accepted from us
  synced_at TEXT,
  demo INTEGER NOT NULL DEFAULT 0      -- 1 = free test checks on a store with no plan
);
CREATE TABLE IF NOT EXISTS addons (
  merchant_id INTEGER NOT NULL,
  slug TEXT NOT NULL,
  subscription_id TEXT NOT NULL,
  status TEXT NOT NULL,                -- active | grace | ended
  period_months INTEGER NOT NULL DEFAULT 1,
  next_due TEXT NOT NULL,              -- when we must call renew
  last_try_day TEXT,                   -- the day we last called renew
  grace_until TEXT,
  last_error TEXT,
  PRIMARY KEY (merchant_id, slug)
);
CREATE TABLE IF NOT EXISTS renewals (
  merchant_id INTEGER NOT NULL,
  slug TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  outcome TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS checks (
  merchant_id INTEGER NOT NULL,
  order_id INTEGER NOT NULL,
  reference_id TEXT,
  total REAL,
  payment_method TEXT,
  score INTEGER,
  reasons TEXT,
  admin_url TEXT,
  charged INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (merchant_id, order_id)
);
CREATE TABLE IF NOT EXISTS blocklist (
  merchant_id INTEGER NOT NULL,
  phone TEXT NOT NULL,
  PRIMARY KEY (merchant_id, phone)
)`);

// ---------- Tokens: Easy Mode delivers them, we keep them fresh ----------

const refreshing = new Map(); // one refresh at a time per merchant: refresh tokens are single-use

async function tokenFor(merchantId, force = false) {
  const store = db.prepare("SELECT * FROM stores WHERE merchant_id = ?").get(merchantId);
  if (!store) throw new Error(`No token for ${merchantId}`);
  const oneDay = 24 * 60 * 60 * 1000;
  if (!force && store.expires_at - Date.now() > oneDay) return store.access_token;

  if (!refreshing.has(merchantId)) {
    const job = (async () => {
      const res = await fetch("https://accounts.salla.sa/oauth2/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: store.refresh_token,
          client_id: process.env.SALLA_CLIENT_ID,
          client_secret: process.env.SALLA_CLIENT_SECRET,
        }),
      });
      if (!res.ok) throw new Error(`Token refresh failed for ${merchantId}: ${res.status}`);
      const t = await res.json();
      // Save BOTH tokens: the old refresh token no longer works
      db.prepare("UPDATE stores SET access_token = ?, refresh_token = ?, expires_at = ? WHERE merchant_id = ?")
        .run(t.access_token, t.refresh_token, Date.now() + t.expires_in * 1000, merchantId);
      return t.access_token;
    })().finally(() => refreshing.delete(merchantId));
    refreshing.set(merchantId, job);
  }
  return refreshing.get(merchantId);
}

// Calls the Merchant API. Returns { status, body }, never throws on an HTTP error.
async function salla(merchantId, method, path, payload) {
  let token = await tokenFor(merchantId);
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(API + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json" },
      body: payload ? JSON.stringify(payload) : undefined,
    });
    if (res.status === 401 && attempt === 0) { token = await tokenFor(merchantId, true); continue; }
    return { status: res.status, body: await res.json().catch(() => ({})) };
  }
}

// ---------- Pay As You Go: count checks here, then tell Salla ----------

// Balance work runs one job at a time per merchant, so a send and a re-read never cross.
const queues = new Map();
function inQueue(merchantId, job) {
  const next = (queues.get(merchantId) || Promise.resolve()).then(job)
    .catch((err) => console.error("balance job failed", merchantId, err.message));
  queues.set(merchantId, next);
  return next;
}

// Send our balance to Salla if it changed since the last accepted value.
async function sendBalance(merchantId) {
  const w = db.prepare("SELECT balance, synced, demo FROM wallet WHERE merchant_id = ?").get(merchantId);
  if (!w || w.demo || w.balance === w.synced) return; // demo checks never go to Salla
  const { status, body } = await salla(merchantId, "POST", "/apps/balance", { balance: w.balance });
  if (status === 201) {
    db.prepare("UPDATE wallet SET synced = ?, synced_at = datetime('now') WHERE merchant_id = ?").run(w.balance, merchantId);
  } else {
    console.error("balance update failed", merchantId, status, body?.error?.code); // the hourly job retries
  }
}

const pushBalance = (merchantId) => inQueue(merchantId, () => sendBalance(merchantId));

// Read Salla's balance and line it up with ours. Salla's number is the one that is billed.
const reconcileBalance = (merchantId) => inQueue(merchantId, async () => {
  let { status, body } = await salla(merchantId, "GET", `/apps/${process.env.SALLA_APP_ID}/subscriptions`);
  // An app that isn't published yet has no subscriptions to list, and Salla answers 404. On your demo store, treat that as no plan.
  if (status === 404 && DEMO_CHECKS) ({ status, body } = { status: 200, body: { data: [] } });
  if (status !== 200) return console.error("subscriptions read failed", merchantId, status);
  const plan = (body.data ?? []).find((s) => s.item_type === "plan" && s.plan_type === "on_demand");
  db.prepare("INSERT OR IGNORE INTO wallet (merchant_id) VALUES (?)").run(merchantId);
  if (!plan) {
    // No Pay As You Go plan: a demo store. Give it test checks once, kept on this server only.
    if (DEMO_CHECKS) db.prepare("UPDATE wallet SET demo = 1, balance = ?, synced = ? WHERE merchant_id = ? AND demo = 0 AND synced_at IS NULL")
      .run(DEMO_CHECKS, DEMO_CHECKS, merchantId);
    return;
  }
  const remote = Number(plan.subscription_balance ?? 0);
  const w = db.prepare("SELECT balance, synced, demo FROM wallet WHERE merchant_id = ?").get(merchantId);
  if (w.demo) {
    // A real plan arrived: drop the test checks and start from Salla's number
    db.prepare("UPDATE wallet SET demo = 0, balance = ?, synced = ?, synced_at = datetime('now') WHERE merchant_id = ?").run(remote, remote, merchantId);
  } else if (remote !== w.synced) {
    // Salla changed the balance (a new plan or a top-up). Keep any usage we have not sent yet.
    const unsent = w.synced - w.balance;
    db.prepare("UPDATE wallet SET balance = ?, synced = ?, synced_at = datetime('now') WHERE merchant_id = ?")
      .run(Math.max(remote - unsent, 0), remote, merchantId);
  }
  await sendBalance(merchantId);
});

// ---------- The product: score each new order ----------

function normalizePhone(raw) {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.length === 10 && d.startsWith("05")) d = "966" + d.slice(1);
  if (d.length === 9 && d.startsWith("5")) d = "966" + d;
  return d.length >= 8 ? "+" + d : null;
}

function addonActive(merchantId) {
  const a = db.prepare("SELECT status FROM addons WHERE merchant_id = ? AND slug = ?").get(merchantId, ADDON_SLUG);
  return a?.status === "active" || a?.status === "grace";
}

function scoreOrder(merchantId, order) {
  const reasons = [];
  let score = 0;
  if (order.payment_method === "cod") { score += 40; reasons.push("cod"); }
  if (Number(order.amounts?.total?.amount) >= HIGH_AMOUNT) { score += 30; reasons.push("high_amount"); }
  if (addonActive(merchantId)) {
    const phone = normalizePhone(`${order.customer?.mobile_code ?? ""}${order.customer?.mobile ?? ""}`);
    const blocked = phone && db.prepare("SELECT 1 FROM blocklist WHERE merchant_id = ? AND phone = ?").get(merchantId, phone);
    if (blocked) { score += 60; reasons.push("blocklisted"); }
  }
  return { score: Math.min(score, 100), reasons };
}

// One step: record the order and take one check from the balance. A repeat delivery charges nothing.
const meterOrder = db.transaction((merchantId, order) => {
  const added = db.prepare("INSERT OR IGNORE INTO checks (merchant_id, order_id, reference_id, total, payment_method, admin_url) VALUES (?, ?, ?, ?, ?, ?)")
    .run(merchantId, order.id, String(order.reference_id ?? ""), Number(order.amounts?.total?.amount ?? 0), order.payment_method ?? null, order.urls?.admin ?? null);
  if (!added.changes) return "duplicate";
  const took = db.prepare("UPDATE wallet SET balance = balance - 1 WHERE merchant_id = ? AND balance >= 1").run(merchantId);
  if (!took.changes) return "no_balance";
  const { score, reasons } = scoreOrder(merchantId, order);
  db.prepare("UPDATE checks SET score = ?, reasons = ?, charged = 1 WHERE merchant_id = ? AND order_id = ?")
    .run(score, JSON.stringify(reasons), merchantId, order.id);
  return "charged";
});

// ---------- Add-on renewals: nobody renews them but you ----------

const addMonths = (iso, n) => { const d = new Date(iso); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString(); };
const addDays = (iso, n) => new Date(new Date(iso).getTime() + n * 86400000).toISOString();
const today = () => new Date().toISOString().slice(0, 10);

// Move the due date one period forward, once per cycle. Both the renew call and the
// renewed webhook call this, and whichever comes second finds nothing to do.
function advanceIfDue(merchantId, slug) {
  const a = db.prepare("SELECT next_due, period_months FROM addons WHERE merchant_id = ? AND slug = ?").get(merchantId, slug);
  if (a && a.next_due <= new Date().toISOString()) {
    db.prepare("UPDATE addons SET next_due = ? WHERE merchant_id = ? AND slug = ?")
      .run(addMonths(a.next_due, a.period_months), merchantId, slug);
  }
}

const STOP = ["not_renewable", "subscription_not_active", "auto_renew_disabled", "addon_not_found", "app_not_installed"];
const PAYMENT = ["payment_failed", "insufficient_balance"];

async function renewAddon(a) {
  const now = new Date().toISOString();
  // Mark today first: even if we crash after the call, we never call twice in one day
  db.prepare("UPDATE addons SET last_try_day = ? WHERE merchant_id = ? AND slug = ?").run(today(), a.merchant_id, a.slug);
  const log = (outcome) => db.prepare("INSERT INTO renewals (merchant_id, slug, outcome) VALUES (?, ?, ?)").run(a.merchant_id, a.slug, outcome);

  let res;
  try {
    res = await salla(a.merchant_id, "POST", `/apps/subscriptions/${a.subscription_id}/renew`);
  } catch (err) {
    res = { status: 0, body: {} }; // network problem
  }
  const code = res.body?.error?.code;

  if (res.status === 200) {
    db.prepare("UPDATE addons SET status = 'active', grace_until = NULL, last_error = NULL WHERE merchant_id = ? AND slug = ?")
      .run(a.merchant_id, a.slug);
    // Salla made a new subscription. Keep its id, unless the renewed webhook already gave it to us.
    if (res.body.data?.id) {
      db.prepare("UPDATE addons SET subscription_id = ? WHERE merchant_id = ? AND slug = ? AND subscription_id = ?")
        .run(String(res.body.data.id), a.merchant_id, a.slug, a.subscription_id);
    }
    advanceIfDue(a.merchant_id, a.slug);
    return log("renewed");
  }
  if (STOP.includes(code)) {
    db.prepare("UPDATE addons SET status = 'ended', last_error = ? WHERE merchant_id = ? AND slug = ?").run(code, a.merchant_id, a.slug);
    return log(code);
  }
  if (PAYMENT.includes(code)) {
    const graceUntil = a.grace_until ?? addDays(now, GRACE_DAYS);
    const status = graceUntil > now ? "grace" : "ended";
    db.prepare("UPDATE addons SET status = ?, grace_until = ?, last_error = ? WHERE merchant_id = ? AND slug = ?")
      .run(status, graceUntil, code, a.merchant_id, a.slug);
    return log(code); // tomorrow's run tries again while the grace lasts
  }
  // 429: this cycle was already renewed today. Never retry: its renewed webhook moves the date.
  if (res.status === 429) return log("already_renewed_today");
  // 5xx or network: try again next hour. The one-per-day limit protects against a double charge.
  db.prepare("UPDATE addons SET last_try_day = NULL, last_error = ? WHERE merchant_id = ? AND slug = ?")
    .run(code || `http_${res.status}`, a.merchant_id, a.slug);
  log(code || `http_${res.status}`);
}

async function hourly() {
  const due = db.prepare(`SELECT * FROM addons WHERE status IN ('active', 'grace') AND next_due <= ?
    AND (last_try_day IS NULL OR last_try_day <> ?)`).all(new Date().toISOString(), today());
  for (const a of due) await renewAddon(a).catch((err) => console.error("renew failed", a.merchant_id, err.message));

  for (const { merchant_id } of db.prepare("SELECT merchant_id FROM stores").all()) {
    await reconcileBalance(merchant_id).catch((err) => console.error("reconcile failed", merchant_id, err.message));
  }
}
setInterval(hourly, 60 * 60 * 1000);
setTimeout(hourly, 5000);

// ---------- Webhooks ----------

// Salla signs every webhook: HMAC-SHA256 of the raw body with your webhook secret, sent in
// X-Salla-Signature. Compared in constant time, so the check doesn't leak how much matched.
function fromSalla(raw, signature) {
  const expected = crypto.createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET).update(raw).digest("hex");
  const a = Buffer.from(expected), b = Buffer.from(signature || "");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Salla posts every event to this one URL (your app's Webhook URL in the Partners Portal).
// express.raw keeps the exact bytes, because the signature is over the body as sent.
app.post("/webhooks/salla", express.raw({ type: "*/*" }), (req, res) => {
  if (!fromSalla(req.body, req.get("X-Salla-Signature"))) return res.status(401).json({ ok: false });
  res.status(200).json({ ok: true });
  handle(JSON.parse(req.body.toString("utf8"))).catch((err) => console.error("webhook failed", err.message));
});

async function handle({ event, merchant, data, created_at }) {
  if (event === "app.store.authorize") {
    db.prepare(`INSERT INTO stores (merchant_id, access_token, refresh_token, expires_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(merchant_id) DO UPDATE SET access_token = excluded.access_token,
        refresh_token = excluded.refresh_token, expires_at = excluded.expires_at`)
      .run(merchant, data.access_token, data.refresh_token, data.expires * 1000);
    console.log(`Store ${merchant} connected`);
    return reconcileBalance(merchant);
  }

  if (event.startsWith("app.subscription.") && (data.item_type ?? "plan") === "plan") { // plan events can leave item_type out
    return reconcileBalance(merchant); // a new or renewed Pay As You Go plan changes the balance
  }

  if (event.startsWith("app.subscription.") && data.item_type === "addon" && data.item_slug === ADDON_SLUG) {
    const subId = String(data.subscription_id ?? data.id);
    if (event === "app.subscription.started") {
      const period = Number(data.plan_period) || 1;
      // Salla writes times in Riyadh time with no zone ("2026-10-25 15:31:32"); a purchase often has no start_date at all.
      const s = String(data.start_date ?? "");
      const start = (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s) ? new Date(s.replace(" ", "T") + "+03:00") : s ? new Date(s) : new Date()).toISOString();
      db.prepare(`INSERT INTO addons (merchant_id, slug, subscription_id, status, period_months, next_due)
        VALUES (?, ?, ?, 'active', ?, ?)
        ON CONFLICT(merchant_id, slug) DO UPDATE SET subscription_id = excluded.subscription_id, status = 'active',
          period_months = excluded.period_months, next_due = excluded.next_due, last_try_day = NULL,
          grace_until = NULL, last_error = NULL`)
        .run(merchant, ADDON_SLUG, subId, period, addMonths(start, period));
    }
    if (event === "app.subscription.renewed") {
      // The new subscription id: the next renew call must use it
      db.prepare("UPDATE addons SET subscription_id = ?, status = 'active', grace_until = NULL, last_error = NULL WHERE merchant_id = ? AND slug = ?")
        .run(subId, merchant, ADDON_SLUG);
      advanceIfDue(merchant, ADDON_SLUG);
    }
    if (event === "app.subscription.canceled" || event === "app.subscription.expired") {
      db.prepare("UPDATE addons SET status = 'ended', last_error = ? WHERE merchant_id = ? AND slug = ?")
        .run(event.split(".").pop(), merchant, ADDON_SLUG);
    }
    return;
  }

  if (event === "order.created") {
    const result = meterOrder(merchant, data);
    console.log(`Order ${data.reference_id}: ${result}`);
    if (result === "charged") await pushBalance(merchant);
    return;
  }

  if (event === "app.uninstalled") {
    for (const table of ["stores", "wallet", "addons", "renewals", "checks", "blocklist"]) {
      db.prepare(`DELETE FROM ${table} WHERE merchant_id = ?`).run(merchant);
    }
  }
}

// ---------- The dashboard page and its API ----------

async function merchantFrom(token) {
  if (!token) return null;
  const res = await fetch("https://api.salla.dev/exchange-authority/v1/introspect", {
    method: "POST",
    headers: { "Content-Type": "application/json", "S-Source": process.env.SALLA_APP_ID },
    body: JSON.stringify({ token }),
  });
  if (!res.ok) return null;
  return (await res.json()).data?.merchant_id ?? null;
}

function overview(merchantId) {
  const w = db.prepare("SELECT balance, synced_at, demo FROM wallet WHERE merchant_id = ?").get(merchantId) ?? { balance: 0, demo: 0 };
  const addon = db.prepare("SELECT status, next_due, grace_until, last_error FROM addons WHERE merchant_id = ? AND slug = ?")
    .get(merchantId, ADDON_SLUG) ?? null;
  return {
    balance: w.balance,
    lowBalance: w.balance <= LOW_BALANCE,
    demo: Boolean(w.demo),
    syncedAt: w.synced_at ?? null,
    addonSlug: ADDON_SLUG,
    addon,
    renewals: db.prepare("SELECT at, outcome FROM renewals WHERE merchant_id = ? ORDER BY rowid DESC LIMIT 5").all(merchantId),
    blocklist: addonActive(merchantId)
      ? db.prepare("SELECT phone FROM blocklist WHERE merchant_id = ? ORDER BY phone").all(merchantId).map((r) => r.phone)
      : [],
    checks: db.prepare(`SELECT order_id, reference_id, total, payment_method, score, reasons, admin_url, charged, created_at
      FROM checks WHERE merchant_id = ? ORDER BY created_at DESC LIMIT 30`).all(merchantId)
      .map((c) => ({ ...c, reasons: JSON.parse(c.reasons || "[]") })),
  };
}

app.post("/api/overview", express.json(), async (req, res) => {
  const merchantId = await merchantFrom(req.body.token);
  if (!merchantId) return res.status(401).json({ error: "unauthorized" });
  res.json(overview(merchantId));
});

app.post("/api/blocklist", express.json(), async (req, res) => {
  const merchantId = await merchantFrom(req.body.token);
  if (!merchantId) return res.status(401).json({ error: "unauthorized" });
  if (!addonActive(merchantId)) return res.status(403).json({ error: "addon_required" });
  const phone = normalizePhone(req.body.phone);
  if (!phone) return res.status(422).json({ error: "invalid_phone" });
  if (req.body.remove) db.prepare("DELETE FROM blocklist WHERE merchant_id = ? AND phone = ?").run(merchantId, phone);
  else db.prepare("INSERT OR IGNORE INTO blocklist (merchant_id, phone) VALUES (?, ?)").run(merchantId, phone);
  res.json(overview(merchantId));
});

app.use("/app", (req, res, next) => {
  // Only the Salla dashboard (s.salla.sa) may show this page in a frame; other sites can't embed it.
  res.setHeader("Content-Security-Policy", "frame-ancestors https://s.salla.sa");
  next();
});
app.get("/app", (req, res) => res.sendFile(new URL("./public/app.html", import.meta.url).pathname));

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`COD Risk Check running on port ${port}`));
