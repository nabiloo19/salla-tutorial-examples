// Hayy Courier: a local courier connected to Salla as a shipping company (the Salla AWB model).
// Merchants create shipping labels for this courier right inside Salla.
//
// How it works:
//   1. A merchant installs the app; Salla sends the store's tokens (app.store.authorize).
//   2. When they create a label, Salla runs the shipment.creating App Function
//      (functions/shipment-creating.ts), which calls this server's courier API. We check the city,
//      price the shipment, make an AWB number, a PDF label and a tracking page, and answer.
//   3. Cancelling runs shipment.cancelling, which calls the cancel route here.
//   4. The courier team moves each shipment along on the /ops board; every step is pushed
//      back to Salla, so the merchant and the customer see the live status.
//
// Files: server.js (webhooks, courier API, pages), db.js (tables), salla.js (Merchant API),
// pages.js (tracking page and ops board HTML), label.js (the PDF label).
// Needs .env: see .env.example (Salla keys, COURIER_API_KEY shared with the functions, OPS_PASSWORD,
// PUBLIC_URL, and the courier's cities, cutoff hour and prices).
import "dotenv/config";
import crypto from "node:crypto";
import express from "express";
import { db } from "./db.js";
import { updateShipment } from "./salla.js";
import { trackingPage, opsPage, STATUS } from "./pages.js";
import { labelPdf } from "./label.js";

const app = express();
const PORT = process.env.PORT || 3000;
const PUBLIC_URL = process.env.PUBLIC_URL; // e.g. https://courier.example.com
const BRAND = process.env.BRAND_NAME || "مندوب الحي";
const COVERED = (process.env.COVERED_CITIES || "الرياض,Riyadh").split(",").map((c) => c.trim().toLowerCase());
const CUTOFF_HOUR = Number(process.env.SAME_DAY_CUTOFF_HOUR || 14);
const BASE_PRICE = Number(process.env.BASE_PRICE || 25); // SAR, VAT included
const COD_FEE = Number(process.env.COD_FEE || 10);

const riyadhNow = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Riyadh" }); // "2026-10-16 13:05:00"
// Compares two secrets in constant time, so they can't be guessed one character at a time.
const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const logEvent = (sallaId, status, note) =>
  db.prepare("INSERT INTO shipment_events (salla_id, status, note, at) VALUES (?, ?, ?, ?)").run(sallaId, status, note, riyadhNow());

// ---------- 1. Salla webhooks: tokens in, tokens out ----------
app.post("/webhooks/salla", express.raw({ type: "*/*" }), (req, res) => {
  const expected = crypto.createHmac("sha256", process.env.SALLA_WEBHOOK_SECRET).update(req.body).digest("hex");
  if (!safeEqual(req.get("X-Salla-Signature") || "", expected)) return res.status(401).json({ error: "bad signature" });

  const { event, merchant, data } = JSON.parse(req.body);
  if (event === "app.store.authorize") {
    // Installing the app opens the merchant's courier account
    db.prepare(
      `INSERT INTO merchants (merchant_id, access_token, refresh_token, expires_at, active) VALUES (?, ?, ?, ?, 1)
       ON CONFLICT(merchant_id) DO UPDATE SET access_token = excluded.access_token,
         refresh_token = excluded.refresh_token, expires_at = excluded.expires_at, active = 1`
    ).run(merchant, data.access_token, data.refresh_token, data.expires);
    console.log(`Courier account ready for store ${merchant}`);
  }
  if (event === "app.uninstalled") {
    db.prepare("UPDATE merchants SET active = 0, access_token = NULL, refresh_token = NULL WHERE merchant_id = ?").run(merchant);
    console.log(`Store ${merchant} uninstalled, account closed`);
  }
  res.json({ ok: true });
});

app.use(express.json());
app.use(express.urlencoded({ extended: false }));

// ---------- 2. Courier API, called by your two App Functions ----------
// The App Functions prove they're yours with the X-Courier-Key header (the same COURIER_API_KEY
// you paste into both functions). The message is Arabic because Salla shows it to the merchant.
function courierKey(req, res, next) {
  if (!safeEqual(req.get("X-Courier-Key") || "", process.env.COURIER_API_KEY)) return res.status(401).json({ message: "مفتاح الربط مع مندوب الحي غير صحيح. تواصل مع الدعم الفني." });
  next();
}

app.post("/v1/salla/shipments", courierKey, (req, res) => {
  const b = req.body;
  const existing = db.prepare("SELECT * FROM shipments WHERE salla_id = ?").get(b.salla_shipment_id);
  if (existing && existing.status !== "cancelled") return res.json(answer(existing)); // Salla retried: same AWB

  const account = db.prepare("SELECT 1 FROM merchants WHERE merchant_id = ? AND active = 1").get(b.merchant_id);
  if (!account) return res.status(403).json({ message: "حساب المتجر غير مفعل لدى مندوب الحي. أعد تثبيت التطبيق ثم حاول مرة أخرى." });

  const covered = (city) => COVERED.includes(String(city || "").trim().toLowerCase());
  if (!covered(b.ship_from?.city) || !covered(b.ship_to?.city)) {
    return res.status(422).json({ message: `مندوب الحي يوصل داخل الرياض فقط. هذه الشحنة من ${b.ship_from?.city || "؟"} إلى ${b.ship_to?.city || "؟"}.` });
  }

  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Riyadh", hour: "numeric", hourCycle: "h23" }).format(new Date()));
  const isReturn = b.kind === "return";
  const cod = b.payment_method === "cod" ? Number(b.cod_amount) || 0 : 0;
  const s = {
    salla_id: b.salla_shipment_id,
    merchant_id: b.merchant_id,
    awb: `HYY${crypto.randomInt(10_000_000, 99_999_999)}`,
    kind: isReturn ? "return" : "shipment",
    order_ref: String(b.order_reference ?? ""),
    status: "in_progress",
    pin: isReturn ? null : String(crypto.randomInt(1000, 10000)),
    track_token: crypto.randomBytes(12).toString("base64url"),
    label_token: crypto.randomBytes(12).toString("base64url"),
    cod_amount: cod,
    boxes: Math.max(1, Number(b.boxes) || 1),
    cost: BASE_PRICE + (cod > 0 ? COD_FEE : 0),
    window: hour < CUTOFF_HOUR ? "اليوم بين 4 و9 مساء" : "غدا بين 4 و9 مساء",
    ship_from: JSON.stringify(b.ship_from || {}),
    ship_to: JSON.stringify(b.ship_to || {}),
    description: b.description || null,
  };
  db.prepare("DELETE FROM shipments WHERE salla_id = ?").run(s.salla_id); // a cancelled one being created again
  db.prepare(
    `INSERT INTO shipments (salla_id, merchant_id, awb, kind, order_ref, status, pin, track_token, label_token,
       cod_amount, boxes, cost, window, ship_from, ship_to, description)
     VALUES (@salla_id, @merchant_id, @awb, @kind, @order_ref, @status, @pin, @track_token, @label_token,
       @cod_amount, @boxes, @cost, @window, @ship_from, @ship_to, @description)`
  ).run(s);
  logEvent(s.salla_id, "in_progress", isReturn ? "تم إنشاء بوليصة المرتجع" : "تم إنشاء البوليصة");
  res.status(201).json(answer(s));
});

function answer(s) {
  return {
    awb: s.awb,
    label_url: `${PUBLIC_URL}/labels/${s.label_token}.pdf`,
    tracking_url: `${PUBLIC_URL}/t/${s.track_token}`,
    cost: s.cost,
    status_note: s.kind === "return" ? `مرتجع، الاستلام من العميل ${s.window}` : `جاهزة للاستلام، التوصيل ${s.window}`,
  };
}

app.post("/v1/salla/shipments/:id/cancel", courierKey, (req, res) => {
  const s = db.prepare("SELECT * FROM shipments WHERE salla_id = ? AND merchant_id = ?").get(req.params.id, req.body.merchant_id);
  if (!s || s.status === "cancelled") return res.json({ cancelled: true }); // nothing to stop on our side
  if (["in_transit", "delivering", "delivered"].includes(s.status)) {
    return res.status(409).json({ message: `لا يمكن الإلغاء: الشحنة ${s.awb} مع المندوب الآن (${STATUS[s.status].ar}).` });
  }
  db.prepare("UPDATE shipments SET status = 'cancelled' WHERE salla_id = ?").run(s.salla_id);
  logEvent(s.salla_id, "cancelled", "ألغى المتجر الشحنة");
  res.json({ cancelled: true });
});

// ---------- 3. Label and tracking pages ----------
app.get("/labels/:file", async (req, res) => {
  const token = req.params.file.replace(/\.pdf$/, "");
  const s = db.prepare("SELECT * FROM shipments WHERE label_token = ?").get(token);
  if (!s) return res.status(404).send("Label not found");
  res.type("application/pdf").set("Content-Disposition", `inline; filename="${s.awb}.pdf"`);
  (await labelPdf(s, BRAND)).pipe(res);
});

app.get("/t/:token", (req, res) => {
  const s = db.prepare("SELECT * FROM shipments WHERE track_token = ?").get(req.params.token);
  if (!s) return res.status(404).send("Shipment not found");
  const events = db.prepare("SELECT * FROM shipment_events WHERE salla_id = ? ORDER BY id DESC").all(s.salla_id);
  res.send(trackingPage(s, events, BRAND));
});

// ---------- 4. Dispatch board: every step is pushed to Salla ----------
// The ops board is for the courier's own team: a simple password (user "ops", OPS_PASSWORD).
app.use("/ops", (req, res, next) => {
  const [user, pass] = Buffer.from((req.get("Authorization") || "").replace("Basic ", ""), "base64").toString().split(":");
  if (user === "ops" && safeEqual(pass || "", process.env.OPS_PASSWORD)) return next();
  res.set("WWW-Authenticate", 'Basic realm="ops"').status(401).send("Login required");
});

app.get("/ops", (req, res) => {
  const rows = db.prepare("SELECT * FROM shipments WHERE status NOT IN ('delivered','cancelled') ORDER BY created_at DESC").all();
  const flash = req.query.msg ? { ok: req.query.ok === "1", text: req.query.msg } : null;
  res.send(opsPage(rows, flash));
});

const STEPS = {
  assign: { from: "in_progress", to: "driver_assigned" },
  pickup: { from: "driver_assigned", to: "in_transit" },
  out: { from: ["in_transit", "to_be_reattempted"], to: "delivering" },
  deliver: { from: "delivering", to: "delivered" },
  fail: { from: "delivering", to: "to_be_reattempted" },
};

app.post("/ops/shipments/:id/:step", async (req, res) => {
  const back = (ok, msg) => res.redirect(`/ops?ok=${ok ? 1 : 0}&msg=${encodeURIComponent(msg)}`);
  const step = STEPS[req.params.step];
  const s = db.prepare("SELECT * FROM shipments WHERE salla_id = ?").get(req.params.id);
  if (!step || !s || ![step.from].flat().includes(s.status)) return back(false, "هذه الخطوة لا تناسب حالة الشحنة الحالية.");

  const body = { shipment_number: s.awb, tracking_number: s.awb, status: step.to };
  let note;
  if (step.to === "driver_assigned") {
    const name = String(req.body.name || "").trim();
    const mobile = String(req.body.mobile || "").replace(/\D/g, "");
    if (!name || mobile.length < 9) return back(false, "اكتب اسم المندوب ورقم جواله.");
    body.driver_info = { name, mobile };
    note = `المندوب ${name} سيستلم الشحنة`;
    db.prepare("UPDATE shipments SET driver_name = ?, driver_mobile = ? WHERE salla_id = ?").run(name, mobile, s.salla_id);
  }
  if (step.to === "in_transit") {
    body.actual_picked_up_at = riyadhNow();
    note = s.kind === "return" ? "استلم المندوب المرتجع من العميل" : "استلم المندوب الشحنة من المتجر";
  }
  if (step.to === "delivering") note = s.kind === "return" ? "المرتجع في الطريق إلى المتجر" : "المندوب في الطريق إلى العميل";
  if (step.to === "delivered") {
    if (s.pin && String(req.body.pin || "").trim() !== s.pin) return back(false, `رمز التسليم غير صحيح للشحنة ${s.awb}. اطلبه من العميل.`);
    body.actual_delivered_at = riyadhNow();
    note = s.pin ? "تم التسليم بعد التحقق من رمز التسليم" : "تم تسليم المرتجع للمتجر";
  }
  if (step.to === "to_be_reattempted") note = "لم نتمكن من الوصول إلى العميل، سنتواصل لترتيب موعد جديد";
  body.status_note = note;

  try {
    await updateShipment(s.merchant_id, s.salla_id, body);
  } catch (err) {
    return back(false, `لم تقبل سلة التحديث: ${err.message}`);
  }
  db.prepare("UPDATE shipments SET status = ? WHERE salla_id = ?").run(step.to, s.salla_id);
  logEvent(s.salla_id, step.to, note);
  back(true, `${s.awb}: ${STATUS[step.to].ar}`);
});

app.get("/", (req, res) => res.json({ app: BRAND, ok: true }));

app.listen(PORT, () => console.log(`Courier running on http://localhost:${PORT}`));
