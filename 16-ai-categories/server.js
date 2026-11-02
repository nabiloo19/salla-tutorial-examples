// AI Categories: an embedded page that finds the store's products with no category, asks an AI
// model (Claude) which category each belongs in, lets the merchant check and rename the suggestions,
// then creates the new categories and assigns the products with one click.
//
// The AI only suggests: nothing changes in the store until the merchant approves. The model gets
// product names and the store's existing categories, nothing about customers.
//
// Needs .env: SALLA_APP_ID, SALLA_WEBHOOK_SECRET, ANTHROPIC_API_KEY (console.anthropic.com); optional PORT.
import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import Database from "better-sqlite3";

for (const key of ["SALLA_APP_ID", "SALLA_WEBHOOK_SECRET", "ANTHROPIC_API_KEY"]) {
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

// 3. Two helpers: which store is asking, and a Merchant API call for that store.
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

// 4. Ask the AI for suggestions. Nothing changes in the store yet.
app.post("/api/suggest", express.json(), async (req, res) => {
  const merchantId = await verifyDashboardToken(req.body.token);
  if (!merchantId) return res.status(401).json({ error: "unauthorized" });
  const token = getToken(merchantId);
  if (!token) return res.status(409).json({ error: "Reinstall the app on this store." });

  const products = (await salla(token, "/products?per_page=50")).data
    .filter((p) => !p.categories || p.categories.length === 0)
    .map((p) => ({ id: p.id, name: p.name, image: p.thumbnail || null }));
  if (!products.length) return res.json({ suggestions: [] });

  const existing = (await salla(token, "/categories?per_page=100")).data.map((c) => c.name);

  const ai = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": process.env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: "claude-sonnet-5-5",
      max_tokens: 2000,
      system:
        "You sort e-commerce products into store categories. Prefer an existing category when one fits. " +
        "Otherwise suggest a short new category name in Arabic. Answer with JSON only: " +
        '[{"id": <product id>, "category": "<name>", "isNew": <true|false>}]',
      messages: [{ role: "user", content: JSON.stringify({ existing_categories: existing, products: products.map(({ id, name }) => ({ id, name })) }) }],
    }),
  });
  if (!ai.ok) return res.status(502).json({ error: "The AI service didn't answer. Try again." });

  const text = (await ai.json()).content?.find((c) => c.type === "text")?.text || "[]";
  let suggestions;
  try {
    suggestions = JSON.parse(text.slice(text.indexOf("["), text.lastIndexOf("]") + 1));
  } catch {
    return res.status(502).json({ error: "The AI answer couldn't be read. Try again." });
  }

  // Keep only products we sent, and attach their names and photos for the page
  const byId = new Map(products.map((p) => [p.id, p]));
  res.json({
    suggestions: suggestions
      .filter((s) => byId.has(s.id) && typeof s.category === "string" && s.category.trim())
      .map((s) => ({ id: s.id, name: byId.get(s.id).name, image: byId.get(s.id).image, category: s.category.trim(), isNew: !existing.includes(s.category.trim()) })),
  });
});

// 5. Apply what the merchant approved.
app.post("/api/apply", express.json(), async (req, res) => {
  const merchantId = await verifyDashboardToken(req.body.token);
  if (!merchantId) return res.status(401).json({ error: "unauthorized" });
  const token = getToken(merchantId);
  if (!token) return res.status(409).json({ error: "Reinstall the app on this store." });
  const choices = Array.isArray(req.body.choices) ? req.body.choices.slice(0, 50) : [];

  const ids = new Map((await salla(token, "/categories?per_page=100")).data.map((c) => [c.name, c.id]));
  let created = 0, assigned = 0;

  for (const { id, category } of choices) {
    const name = String(category || "").trim().slice(0, 100);
    if (!name) continue;
    if (!ids.has(name)) {
      const c = await salla(token, "/categories", { method: "POST", body: JSON.stringify({ name }) });
      ids.set(name, c.data.id);
      created++;
    }
    await salla(token, `/products/${Number(id)}`, {
      method: "PUT",
      body: JSON.stringify({ categories: [ids.get(name)] }),
    });
    assigned++;
  }
  res.json({ created, assigned });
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
app.listen(port, () => console.log(`AI Categories is running on http://localhost:${port}`));
