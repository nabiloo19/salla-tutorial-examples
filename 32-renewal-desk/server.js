// Renewal Desk: a scheduler for Salla Recurring Payments. Salla doesn't renew subscriptions on its own:
// your app calls the charge endpoint when a subscription is due, Salla charges the customer's card,
// creates the renewal order and tells you the result in a webhook. This is that scheduler, with
// retries for failed charges and a desk in the dashboard to see every subscription.
//
// Needs .env: SALLA_APP_ID, SALLA_CLIENT_ID, SALLA_CLIENT_SECRET, SALLA_WEBHOOK_SECRET; optional PORT.
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import Database from "better-sqlite3";
import cron from "node-cron";

const API = "https://api.salla.dev/admin/v2";
const MAX_ATTEMPTS = 3; // the first try plus two retries
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const app = express();
const db = new Database("renewals.db");
db.exec(`
CREATE TABLE IF NOT EXISTS stores (
  merchant_id INTEGER PRIMARY KEY,
  access_token TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  settings TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS subscriptions (
  id INTEGER PRIMARY KEY,
  merchant_id INTEGER NOT NULL,
  customer_id INTEGER,
  slug TEXT,
  amount REAL,
  currency TEXT,
  valid_till TEXT NOT NULL,
  interval_unit TEXT NOT NULL,
  interval_count INTEGER NOT NULL,
  grace_days INTEGER,
  status TEXT NOT NULL DEFAULT 'active',
  next_try_at TEXT,
  last_error TEXT
);
CREATE TABLE IF NOT EXISTS charges (
  subscription_id INTEGER NOT NULL,
  valid_till TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'claimed',
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (subscription_id, valid_till, attempt)
)`);

// ---------- Dates: Salla sends ISO dates; we keep them as UTC ISO strings ----------
// Salla sends times with a zone ("2025-11-11T09:00:00+03:00"), or in Riyadh time with none ("2026-10-25 15:31:32").
const iso = (d) => new Date(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(d) ? d.replace(" ", "T") + "+03:00" : d).toISOString();

function addInterval(isoDate, unit, count) {
  const d = new Date(isoDate);
  if (unit === "day") d.setUTCDate(d.getUTCDate() + count);
  else if (unit === "week") d.setUTCDate(d.getUTCDate() + 7 * count);
  else if (unit === "month") d.setUTCMonth(d.getUTCMonth() + count);
  else if (unit === "year") d.setUTCFullYear(d.getUTCFullYear() + count);
  return d.toISOString();
}

// Saudi Arabia is UTC+3 all year (no daylight saving).
const riyadh = (ms) => new Date(ms + 3 * HOUR);
const atRiyadhHour = (y, m, d, h) => Date.UTC(y, m, d, h - 3);

// ---------- Settings (saved from app.settings.updated) ----------
function settingsFor(merchantId) {
  const row = db.prepare("SELECT settings FROM stores WHERE merchant_id = ?").get(merchantId);
  const s = row ? JSON.parse(row.settings) : {};
  const num = (v, fallback) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Number(v) : fallback);
  return {
    chargeHour: num(s.charge_hour, 10),
    graceDays: num(s.grace_days, 5),
    payday: num(s.payday, 27),
  };
}

// ---------- Tokens: refresh a day early, one refresh at a time per store ----------
const refreshing = new Map(); // one process: a promise per merchant is our lock

async function tokenFor(merchantId) {
  const store = db.prepare("SELECT * FROM stores WHERE merchant_id = ?").get(merchantId);
  if (!store) return null;
  if (store.expires_at - Date.now() > DAY) return store.access_token;
  if (!refreshing.has(merchantId)) {
    refreshing.set(merchantId, refreshToken(store).finally(() => refreshing.delete(merchantId)));
  }
  return refreshing.get(merchantId);
}

async function refreshToken(store) {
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
  if (!res.ok) throw new Error(`Token refresh for ${store.merchant_id} failed: ${res.status}`);
  const t = await res.json();
  // The old refresh token stops working now, so save both new tokens before anything else.
  db.prepare("UPDATE stores SET access_token = ?, refresh_token = ?, expires_at = ? WHERE merchant_id = ?")
    .run(t.access_token, t.refresh_token, t.expires * 1000, store.merchant_id);
  return t.access_token;
}

async function salla(merchantId, method, path, body) {
  const token = await tokenFor(merchantId);
  if (!token) throw new Error("This store has no access token");
  const res = await fetch(API + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, json };
}

// ---------- 1. Webhooks ----------
function fromSalla(raw, signature) {
  const expected = crypto.createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET).update(raw).digest("hex");
  const a = Buffer.from(expected), b = Buffer.from(signature || "");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Salla posts every event to this one URL (your app's Webhook URL in the Partners Portal).
// express.raw keeps the exact bytes, because the signature is over the body as sent.
app.post("/webhooks/salla", express.raw({ type: "*/*" }), (req, res) => {
  if (!fromSalla(req.body, req.get("X-Salla-Signature"))) return res.status(401).end();
  res.status(200).end();

  const event = JSON.parse(req.body.toString("utf8"));
  try {
    handleEvent(event);
  } catch (err) {
    console.error("webhook failed", event.event, err.message);
  }
});

function handleEvent({ event, merchant, data }) {
  if (event === "app.store.authorize") {
    db.prepare(`INSERT INTO stores (merchant_id, access_token, refresh_token, expires_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(merchant_id) DO UPDATE SET access_token = excluded.access_token,
        refresh_token = excluded.refresh_token, expires_at = excluded.expires_at`)
      .run(merchant, data.access_token, data.refresh_token, data.expires * 1000);
    enableRecurringPayments(merchant);
  }

  if (event === "app.settings.updated") {
    db.prepare(`INSERT INTO stores (merchant_id, access_token, refresh_token, expires_at, settings) VALUES (?, '', '', 0, ?)
      ON CONFLICT(merchant_id) DO UPDATE SET settings = excluded.settings`)
      .run(merchant, JSON.stringify(data.settings || {}));
  }

  if (event === "app.uninstalled") {
    const ids = db.prepare("SELECT id FROM subscriptions WHERE merchant_id = ?").all(merchant).map((r) => r.id);
    for (const id of ids) db.prepare("DELETE FROM charges WHERE subscription_id = ?").run(id);
    db.prepare("DELETE FROM subscriptions WHERE merchant_id = ?").run(merchant);
    db.prepare("DELETE FROM stores WHERE merchant_id = ?").run(merchant);
  }

  if (event === "subscription.created") {
    db.prepare(`INSERT INTO subscriptions
        (id, merchant_id, customer_id, slug, amount, currency, valid_till, interval_unit, interval_count, grace_days)
      VALUES (@id, @merchant_id, @customer_id, @slug, @amount, @currency, @valid_till, @interval_unit, @interval_count, @grace_days)
      ON CONFLICT(id) DO NOTHING`).run({
      id: data.id,
      merchant_id: merchant,
      customer_id: data.reference?.customer ?? null,
      slug: data.slug ?? null,
      amount: data.total?.amount ?? null,
      currency: data.total?.currency ?? null,
      valid_till: iso(data.valid_till),
      interval_unit: data.interval_unit,
      interval_count: data.interval_count,
      grace_days: data.meta?.grace_period != null ? Number(data.meta.grace_period) : null,
    });
  }

  if (event === "subscription.charge.succeeded") chargeSucceeded(data);
  if (event === "subscription.charge.failed") chargeFailed(data.id, data.message || "Payment declined");

  if (event === "subscription.updated" && data.valid_till) {
    db.prepare("UPDATE subscriptions SET valid_till = ? WHERE id = ? AND status != 'charging'").run(iso(data.valid_till), data.id);
  }

  if (event === "subscription.cancelled") {
    db.prepare("UPDATE subscriptions SET status = 'cancelled', next_try_at = NULL WHERE id = ?").run(data.id);
  }
}

async function enableRecurringPayments(merchantId) {
  const r = await salla(merchantId, "PUT", "/settings/fields/enable_recurring_payment", { value: true });
  if (!r.ok) console.error("Could not turn on recurring payments for", merchantId, r.status);
}

// ---------- 2. The outcome comes from the webhook ----------
// The open attempt is the one we claimed and haven't heard back about yet.
const openAttempt = (subId) => db.prepare(
  "SELECT rowid, * FROM charges WHERE subscription_id = ? AND status IN ('claimed', 'sent', 'unknown') ORDER BY attempt DESC LIMIT 1"
).get(subId);

function chargeSucceeded(data) {
  const sub = db.prepare("SELECT * FROM subscriptions WHERE id = ?").get(data.id);
  if (!sub) return;
  const attempt = openAttempt(sub.id);
  if (!attempt) return; // already recorded (Salla can deliver an event more than once)

  db.prepare("UPDATE charges SET status = 'succeeded' WHERE rowid = ?").run(attempt.rowid);
  // The paid period moves forward by one interval.
  const next = data.valid_till && iso(data.valid_till) > sub.valid_till
    ? iso(data.valid_till)
    : addInterval(sub.valid_till, sub.interval_unit, sub.interval_count);
  db.prepare("UPDATE subscriptions SET status = 'active', valid_till = ?, next_try_at = NULL, last_error = NULL WHERE id = ?")
    .run(next, sub.id);
}

function chargeFailed(subId, reason) {
  const sub = db.prepare("SELECT * FROM subscriptions WHERE id = ?").get(subId);
  if (!sub) return;
  const attempt = openAttempt(sub.id);
  if (!attempt) return; // already recorded

  db.prepare("UPDATE charges SET status = 'failed', error = ? WHERE rowid = ?").run(String(reason), attempt.rowid);
  const next = attempt.attempt < MAX_ATTEMPTS ? nextRetry(sub, Date.now()) : null;
  db.prepare("UPDATE subscriptions SET status = ?, next_try_at = ?, last_error = ? WHERE id = ?")
    .run(next ? "retrying" : "lapsed", next, String(reason), sub.id);
}

// ---------- 3. When to try again ----------
// Many customers in Saudi Arabia are paid on the 27th. If payday falls inside the grace
// period, retry on payday at the store's charge hour. Otherwise retry two days later.
function nextRetry(sub, now) {
  const { chargeHour, graceDays, payday } = settingsFor(sub.merchant_id);
  const grace = sub.grace_days ?? graceDays;
  const graceEnd = new Date(sub.valid_till).getTime() + grace * DAY;

  const candidates = [];
  if (payday > 0) {
    const r = riyadh(now);
    for (let i = 0; i < 2; i++) {
      const t = atRiyadhHour(r.getUTCFullYear(), r.getUTCMonth() + i, payday, chargeHour);
      if (t > now + 12 * HOUR) { candidates.push(t); break; }
    }
  }
  const r2 = riyadh(now + 2 * DAY);
  candidates.push(atRiyadhHour(r2.getUTCFullYear(), r2.getUTCMonth(), r2.getUTCDate(), chargeHour));

  const fits = candidates.find((t) => t <= graceEnd);
  return fits ? iso(fits) : null;
}

// ---------- 4. The scheduler: claim first, call second ----------
// `sub.tries` was counted when the subscription was picked as due. Two workers that picked
// it at the same moment ask for the same attempt number, and the UNIQUE key lets only one win.
function claim(sub) {
  const attempt = sub.tries + 1;
  if (attempt > MAX_ATTEMPTS) return null;
  const won = db.prepare("INSERT INTO charges (subscription_id, valid_till, attempt) VALUES (?, ?, ?) ON CONFLICT DO NOTHING")
    .run(sub.id, sub.valid_till, attempt).changes === 1;
  if (!won) return null;
  db.prepare("UPDATE subscriptions SET status = 'charging' WHERE id = ?").run(sub.id);
  return attempt;
}

async function chargeOne(sub) {
  const attempt = claim(sub);
  if (!attempt) return false;
  // Only moves a row that is still "claimed": the webhook may already have answered.
  const mark = (status, error = null) =>
    db.prepare("UPDATE charges SET status = ?, error = ? WHERE subscription_id = ? AND valid_till = ? AND attempt = ? AND status = 'claimed'")
      .run(status, error, sub.id, sub.valid_till, attempt);

  try {
    const r = await salla(sub.merchant_id, "POST", `/subscriptions/${sub.id}/charge`);
    // 404: Salla has no such subscription (cancelled or removed). Retrying can never work, so stop.
    if (r.status === 404) mark("failed", r.json?.error?.message || "HTTP 404");
    else mark("sent");
    if (r.status === 404) db.prepare("UPDATE subscriptions SET status = 'cancelled', next_try_at = NULL, last_error = ? WHERE id = ?").run(r.json?.error?.message || "HTTP 404", sub.id);
    // Any other refusal is a failed attempt. A 200 only means "accepted": the webhook says how it ended.
    else if (!r.ok) chargeFailed(sub.id, r.json?.error?.message || `HTTP ${r.status}`);
  } catch (err) {
    // No answer at all: we can't know if Salla charged, so we never retry blindly.
    // The subscription stays "charging" until the webhook arrives.
    mark("unknown", err.message);
  }
  return true;
}

async function runStore(merchantId, { force = false } = {}) {
  const { chargeHour } = settingsFor(merchantId);
  if (!force && riyadh(Date.now()).getUTCHours() !== chargeHour) return 0;

  const now = iso(Date.now());
  const due = db.prepare(`SELECT s.*, (SELECT COUNT(*) FROM charges c
        WHERE c.subscription_id = s.id AND c.valid_till = s.valid_till) AS tries
      FROM subscriptions s WHERE s.merchant_id = ?
      AND ((s.status = 'active' AND s.valid_till <= ?) OR (s.status = 'retrying' AND s.next_try_at <= ?))`)
    .all(merchantId, now, now);
  let sent = 0;
  for (const sub of due) if (await chargeOne(sub)) sent++;
  return sent;
}

cron.schedule("0 * * * *", async () => {
  for (const { merchant_id } of db.prepare("SELECT merchant_id FROM stores WHERE access_token != ''").all()) {
    try { await runStore(merchant_id); }
    catch (err) { console.error("scheduler failed", merchant_id, err.message); }
  }
});

// ---------- 5. The dashboard page and its API ----------
async function merchantFromToken(token) {
  if (!token) return null;
  const check = await fetch("https://api.salla.dev/exchange-authority/v1/introspect", {
    method: "POST",
    headers: { "Content-Type": "application/json", "S-Source": process.env.SALLA_APP_ID },
    body: JSON.stringify({ token }),
  });
  if (!check.ok) return null;
  return (await check.json()).data?.merchant_id ?? null;
}

function deskFor(merchantId) {
  const now = Date.now();
  const subs = db.prepare("SELECT * FROM subscriptions WHERE merchant_id = ? AND status != 'cancelled' ORDER BY valid_till")
    .all(merchantId);
  const history = db.prepare(`SELECT c.subscription_id, c.attempt, c.status, c.error, c.created_at, s.amount, s.currency, s.customer_id
      FROM charges c JOIN subscriptions s ON s.id = c.subscription_id
      WHERE s.merchant_id = ? ORDER BY c.created_at DESC LIMIT 12`).all(merchantId);
  const { payday, chargeHour } = settingsFor(merchantId);
  return {
    chargeHour,
    payday,
    upcoming: subs.filter((s) => s.status === "active" && new Date(s.valid_till).getTime() < now + 7 * DAY),
    retrying: subs.filter((s) => s.status === "retrying").map((s) => ({
      ...s, onPayday: payday > 0 && riyadh(new Date(s.next_try_at).getTime()).getUTCDate() === payday,
    })),
    waiting: subs.filter((s) => s.status === "charging"),
    lapsed: subs.filter((s) => s.status === "lapsed"),
    activeCount: subs.filter((s) => s.status !== "lapsed").length,
    history,
  };
}

app.post("/api/desk", express.json(), async (req, res) => {
  const merchantId = await merchantFromToken(req.body.token);
  if (!merchantId) return res.status(401).json({ error: "unauthorized" });
  let sent = null;
  if (req.body.runNow) sent = await runStore(merchantId, { force: true });
  res.json({ ...deskFor(merchantId), sent });
});

app.post("/api/cancel", express.json(), async (req, res) => {
  const merchantId = await merchantFromToken(req.body.token);
  if (!merchantId) return res.status(401).json({ error: "unauthorized" });
  const sub = db.prepare("SELECT id FROM subscriptions WHERE id = ? AND merchant_id = ?").get(Number(req.body.id), merchantId);
  if (!sub) return res.status(404).json({ error: "not found" });
  const r = await salla(merchantId, "DELETE", `/subscriptions/${sub.id}`);
  if (!r.ok) return res.status(502).json({ error: r.json?.error?.message || `HTTP ${r.status}` });
  db.prepare("UPDATE subscriptions SET status = 'cancelled', next_try_at = NULL WHERE id = ?").run(sub.id);
  res.json(deskFor(merchantId));
});

app.get("/app", (req, res) => {
  // Only the Salla dashboard (s.salla.sa) may show this page in a frame; other sites can't embed it.
  res.setHeader("Content-Security-Policy", "frame-ancestors https://s.salla.sa");
  res.sendFile(new URL("./public/app.html", import.meta.url).pathname);
});

const port = Number(process.env.PORT || 3000);
app.listen(port, (err) => {
  if (err) throw err;
  console.log(`Renewal Desk running on port ${port}`);
});

