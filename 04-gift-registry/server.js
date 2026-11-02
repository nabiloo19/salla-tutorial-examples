// Gift Registry: customers make a gift list from the store's products and share its link;
// friends buy gifts from it, and the list shows what's still free without saying who bought what.
//
// This tutorial connects with Custom Mode (OAuth): the merchant is sent to Salla from /connect
// and comes back to /callback with a code that we swap for the store's tokens.
//
// Files: server.js (OAuth, webhooks, routes), registry.js (the store-side API the snippet calls),
// db.js (SQLite tables and the safe hold/buy transactions), salla.js (OAuth, token refresh,
// Merchant API, customer check), snippet.js (the buttons and list page on the store).
// Needs .env: SALLA_CLIENT_ID, SALLA_CLIENT_SECRET, SALLA_WEBHOOK_SECRET and APP_URL (see .env.example).
import "dotenv/config";
import crypto from "node:crypto";
import express from "express";
import cookieParser from "cookie-parser";
import * as db from "./db.js";
import * as salla from "./salla.js";
import { storeApi, onOrderCreated } from "./registry.js";

for (const key of ["SALLA_CLIENT_ID", "SALLA_CLIENT_SECRET", "SALLA_WEBHOOK_SECRET", "APP_URL"]) {
  if (!process.env[key]) throw new Error(`Missing ${key} in .env`);
}

const app = express();
app.use(cookieParser());

// A small Arabic page for the merchant.
function page(res, status, title, text, english) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  res.status(status).type("html").send(`<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;
font-family:system-ui,"Segoe UI",Tahoma,sans-serif;background:light-dark(#f5f7f7,#121616);color:light-dark(#1d2a2c,#e6eeee)}
main{max-width:420px;margin:16px;padding:32px 24px;border-radius:16px;text-align:center;
background:light-dark(#fff,#1c2324);box-shadow:0 1px 3px #0002}h1{font-size:1.3rem;margin:0 0 8px}p{margin:0;line-height:1.8;opacity:.8}small{display:block;margin-top:12px;opacity:.6}</style>
<main><h1>${esc(title)}</h1><p>${esc(text)}</p><small dir="ltr" lang="en">${esc(english)}</small></main></html>`);
}

// ---------- 1. /connect: send the merchant to Salla ----------

app.get("/connect", (req, res) => {
  // Hex has no hyphens. Salla strips hyphens from state, so a UUID would not match.
  const state = crypto.randomBytes(16).toString("hex");
  res.cookie("salla_state", state, { httpOnly: true, secure: true, sameSite: "lax", maxAge: 10 * 60 * 1000 });
  res.redirect(salla.authorizeUrl(state));
});

// ---------- 2. /callback: Salla sends the merchant back with a code ----------

app.get("/callback", async (req, res) => {
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const state = typeof req.query.state === "string" ? req.query.state : "";
  if (!code) return page(res, 400, "لا يوجد رمز ربط", "ابدأ الربط من جديد.", "Missing authorization code.");

  // A merchant can install from Salla's side. Then Salla sends its own state
  // and there is no cookie: that's a valid install, not an attack.
  const expected = req.cookies.salla_state;
  if (expected && state.replaceAll("-", "") !== expected) {
    return page(res, 400, "تعذّر التحقق من الطلب", "ابدأ الربط من جديد من /connect.", "State does not match.");
  }
  res.clearCookie("salla_state");

  try {
    const tokens = await salla.exchangeCode(code);
    const merchant = await salla.getMerchant(tokens.access_token);
    db.saveStore(merchant.id, merchant.name, tokens, code);
    console.log("Connected store", merchant.id);
    page(res, 200, `تم ربط ${merchant.name}`, "قائمة الهدايا جاهزة الآن في متجرك.", `Connected to ${merchant.name}.`);
  } catch (err) {
    // A reload sends the same code again. If it already connected a store, say so.
    if (db.isUsedCode(code)) return page(res, 200, "متجرك مربوط مسبقاً", "لا تحتاج لفعل شيء.", "Your store is already connected.");
    console.error("Connect failed:", err.message); // never log token values
    page(res, 400, "تعذّر ربط المتجر", "ثبّت التطبيق مرة أخرى.", "Could not connect the store. Try installing again.");
  }
});

// ---------- 3. Webhooks: check the signature on the raw body ----------

function fromSalla(raw, signature) {
  const expected = Buffer.from(crypto.createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET).update(raw).digest("hex"));
  const given = Buffer.from(String(signature || ""));
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

app.post("/webhooks/salla", express.raw({ type: "*/*" }), (req, res) => {
  if (!Buffer.isBuffer(req.body) || !fromSalla(req.body, req.get("X-Salla-Signature"))) return res.status(401).end();
  res.status(200).end(); // answer first, then do the work
  const event = JSON.parse(req.body.toString("utf8"));
  if (event.event === "order.created") onOrderCreated(event.merchant, event.data);
  if (event.event === "app.uninstalled") {
    db.forgetStore(event.merchant);
    console.log("Removed the data of store", event.merchant);
  }
  // This app gets its tokens from /callback, so it doesn't use app.store.authorize.
});

// ---------- 4. The store side: what the snippet calls ----------

app.use("/api/store/:storeId", storeApi);

app.use((err, req, res, next) => {
  console.error(err.message);
  res.status(err.status || 500).json({ error: err.status ? err.message : "server_error" });
});

const port = process.env.PORT || 3000;
app.listen(port, (err) => {
  if (err) throw err;
  console.log(`Gift Registry is running on http://localhost:${port}`);
});
