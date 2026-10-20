// mock-crm.js: a stand-in CRM for testing. Swap CRM_URL for your real CRM later.
import express from "express";

const app = express();
const contacts = new Map(); // external_id -> contact

app.post("/contacts/upsert", express.json(), (req, res) => {
  const c = req.body;
  if (!c?.external_id) return res.status(400).json({ error: "external_id is required" });
  contacts.set(c.external_id, { ...contacts.get(c.external_id), ...c, updated_at: new Date().toISOString() });
  console.log("upserted", c.external_id);
  res.json({ ok: true });
});

app.get("/contacts", (req, res) => res.json([...contacts.values()]));

app.listen(4000, () => console.log("Mock CRM on http://localhost:4000/contacts"));
