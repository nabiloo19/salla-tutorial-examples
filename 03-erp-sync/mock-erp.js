// A pretend ERP for testing, so you can run the app without your merchant's real system.
// Run it with `node mock-erp.js`, and set the app's ERP URL to its public address and the key to "test-key".
import express from "express";

const app = express();
app.use(express.json());
const KEY = process.env.MOCK_ERP_KEY || "test-key";
// Everything lives in memory: restart it and it starts over. Use a SKU that exists in your store.
const stock = [{ sku: "DEMO-SKU-1", on_hand: 14, changed_at: new Date().toISOString() }];
const orders = [];

// Like a real ERP, every call needs the API key.
app.use((req, res, next) => (req.get("Authorization") === `Bearer ${KEY}` ? next() : res.status(401).json({ error: "bad_key" })));

app.get("/stock", (req, res) => {
  const since = String(req.query.changed_since || "1970-01-01T00:00:00Z");
  res.json(stock.filter((s) => s.changed_at > since).map(({ sku, on_hand }) => ({ sku, on_hand })));
});

// Rejects a second order with the same external_id (409), the way the app expects a real ERP to.
app.post("/sales-orders", (req, res) => {
  if (orders.some((o) => o.external_id === req.body.external_id)) return res.status(409).json({ error: "duplicate" });
  orders.push(req.body);
  console.log("Sales order", req.body.external_id, JSON.stringify(req.body.lines));
  res.status(201).json({ ok: true });
});

// Change stock by hand while testing: POST /stock {"sku":"DEMO-SKU-1","on_hand":3}
app.post("/stock", (req, res) => {
  const row = stock.find((s) => s.sku === req.body.sku) || stock[stock.push({ sku: req.body.sku }) - 1];
  Object.assign(row, { on_hand: Number(req.body.on_hand), changed_at: new Date().toISOString() });
  res.json(row);
});

const port = Number(process.env.MOCK_ERP_PORT) || 4000;
app.listen(port, () => console.log(`Mock ERP on http://localhost:${port}`));
