// The API the store-side snippet calls: read a list, manage your own list, and hold a gift.
// Every route is under /api/store/:storeId, so one server serves many stores.
import express from "express";
import * as db from "./db.js";
import { sallaApi, verifyCustomer } from "./salla.js";

export const storeApi = express.Router({ mergeParams: true });

// The snippet runs on the store's own domain, so these routes allow any origin.
// They use no cookies: a customer is proven only by the login token in the body.
storeApi.use((req, res, next) => {
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();
  req.storeId = Number(req.params.storeId);
  if (!db.getStore(req.storeId)) return res.status(404).json({ error: "store_not_connected" });
  next();
}, express.json());

async function requireCustomer(req, res, next) {
  req.customer = await verifyCustomer(req.storeId, req.body?.token);
  if (!req.customer) return res.status(401).json({ error: "login_required" });
  next();
}

// What anyone with the link may see. Never who bought what.
function view(list, customer) {
  const items = db.listItems(list.id, customer?.id).map((i) => ({
    id: i.id,
    product_id: i.product_id,
    name: i.name,
    image: i.image,
    price: i.price,
    wanted: i.wanted,
    bought: Math.min(i.bought, i.wanted),
    left: Math.max(0, i.wanted - i.bought - i.held),
    my_hold: i.my_hold || null,
  }));
  const mine = Boolean(customer && customer.id === list.owner_id);
  return { id: list.id, title: list.title, occasion: list.occasion, owner_name: list.owner_name, mine, items };
}

// ---------- read a list (public, by its link) ----------

storeApi.get("/lists/:listId", (req, res) => {
  const list = db.findList(req.storeId, req.params.listId);
  if (!list) return res.status(404).json({ error: "not_found" });
  res.json(view(list));
});

// The same list, as seen by a logged-in customer (marks their own holds).
storeApi.post("/lists/:listId/view", requireCustomer, (req, res) => {
  const list = db.findList(req.storeId, req.params.listId);
  if (!list) return res.status(404).json({ error: "not_found" });
  res.json(view(list, req.customer));
});

// ---------- the owner's own list ----------

storeApi.post("/my-list", requireCustomer, (req, res) => {
  const list = db.findListOf(req.storeId, req.customer.id);
  res.json({ list: list ? view(list, req.customer) : null, first_name: req.customer.first_name });
});

storeApi.post("/my-list/create", requireCustomer, (req, res) => {
  const title = String(req.body.title || "").replace(/#/g, "").trim().slice(0, 60);
  const occasion = req.body.occasion === "baby" ? "baby" : "wedding";
  if (title.length < 2) return res.status(400).json({ error: "bad_title" });
  const list = db.findListOf(req.storeId, req.customer.id) || db.createList(req.storeId, req.customer, title, occasion);
  res.status(201).json({ list: view(list, req.customer) });
});

storeApi.post("/my-list/items", requireCustomer, async (req, res, next) => {
  const list = db.findListOf(req.storeId, req.customer.id);
  if (!list) return res.status(409).json({ error: "no_list" });
  const productId = Number(req.body.product_id);
  const wanted = Number(req.body.wanted || 1);
  if (!Number.isInteger(productId) || productId <= 0) return res.status(400).json({ error: "bad_product" });
  if (!Number.isInteger(wanted) || wanted < 1 || wanted > 20) return res.status(400).json({ error: "bad_quantity" });
  try {
    // Name, image and price come from Salla with the store's token, never from the browser.
    const p = await sallaApi(req.storeId, `/products/${productId}`);
    if (p.options?.length) return res.status(422).json({ error: "has_options" });
    db.addItem(list.id, { id: p.id, name: p.name, image: p.thumbnail || p.main_image || "", price: p.price?.amount ?? null }, wanted);
    res.status(201).json({ list: view(list, req.customer) });
  } catch (err) {
    if (err.status === 404) return res.status(404).json({ error: "bad_product" });
    next(err);
  }
});

storeApi.post("/my-list/items/:itemId/remove", requireCustomer, (req, res) => {
  const list = db.findListOf(req.storeId, req.customer.id);
  if (!list) return res.status(409).json({ error: "no_list" });
  if (!db.removeItem(list.id, Number(req.params.itemId))) return res.status(409).json({ error: "in_use" });
  res.json({ list: view(list, req.customer) });
});

// ---------- a friend buys a gift ----------

storeApi.post("/lists/:listId/items/:itemId/hold", requireCustomer, (req, res) => {
  const list = db.findList(req.storeId, req.params.listId);
  if (!list) return res.status(404).json({ error: "not_found" });
  const { item, code, error } = db.holdItem(list.id, Number(req.params.itemId), req.customer.id);
  if (error === "not_found") return res.status(404).json({ error });
  if (error) return res.status(409).json({ error, list: view(list, req.customer) });
  // The snippet puts this note on the cart item. Salla sends it back in order.created.
  res.json({ product_id: item.product_id, notes: `#GL-${code} هدية لقائمة: ${list.title}`, list: view(list, req.customer) });
});

// ---------- order.created: mark the gifts as bought ----------

export function onOrderCreated(merchantId, order) {
  for (const line of order?.items || []) {
    const match = /#GL-([0-9A-F]{8})\b/.exec(String(line.notes || ""));
    if (!match) continue;
    const counted = db.markBought(merchantId, match[1], Number(line.product?.id), Number(order.id));
    console.log(counted ? `Gift bought in order ${order.id}` : `Gift note in order ${order.id} was already counted or doesn't match`);
  }
}
