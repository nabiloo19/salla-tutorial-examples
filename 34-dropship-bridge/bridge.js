// The bridge: split an order by supplier, cancel with the order, and each supplier step (accept,
// report a problem, mark shipped) pushed back to Salla as a shipment with tracking.
import crypto from "node:crypto";
import db from "./db.js";
import { sallaApi } from "./salla.js";

// ---------- 1. The order arrives: one purchase order per supplier ----------

export const splitOrder = db.transaction((merchantId, order) => {
  if (!order?.id || !order.shipping?.address) return 0; // nothing to ship: digital products, gift cards
  const bySupplier = new Map();
  for (const line of order.items || []) {
    const mapped = db.prepare("SELECT * FROM supplier_products WHERE merchant_id = ? AND product_id = ?").get(merchantId, Number(line.product?.id));
    if (!mapped) continue; // the merchant ships this one from their own stock
    const qty = Math.max(1, Number(line.quantity) || 1);
    const price = Number(line.amounts?.total?.amount ?? line.amounts?.price_without_tax?.amount) || 0;
    const list = bySupplier.get(mapped.supplier_id) ?? [];
    list.push({
      item_id: line.id, product_id: mapped.product_id, name: String(line.name || mapped.name), sku: String(line.sku || ""),
      quantity: qty, options: (line.options || []).map((o) => `${o.name}: ${o.value?.name ?? o.value ?? ""}`).filter((s) => s.length > 2),
      price, weight: Number(line.weight) || 0, image: mapped.image, cost: mapped.cost * qty,
    });
    bySupplier.set(mapped.supplier_id, list);
  }

  // Only what the courier needs. The supplier never sees prices, other suppliers' items, or the customer's email.
  const s = order.shipping;
  const shipTo = {
    name: s.receiver?.name ?? "", phone: s.receiver?.phone ?? "",
    city: s.address.city ?? "",
    // shipping_address already holds the street and block; build it from the parts only when it is missing.
    address: s.address.shipping_address || [s.address.street_number, s.address.block].filter(Boolean).join("، "),
    postal_code: s.address.postal_code ?? "",
  };
  // Salla needs more than the supplier sees to record a shipment. Kept apart, so the supplier's page never shows the email.
  const sallaShip = {
    email: s.receiver?.email || order.customer?.email || "", country: s.address.country ?? "SA",
    street_number: s.address.street_number ?? "", block: s.address.block ?? "", short_address: s.address.short_address ?? null,
    geo: s.address.geo_coordinates ?? null, branch_id: order.shipment_branch?.[0]?.id ?? null,
  };
  const cod = order.payment_method === "cod";
  const orderTotal = Number(order.amounts?.total?.amount) || 0;
  let made = 0;
  for (const [supplierId, lines] of bySupplier) {
    const total = lines.reduce((sum, l) => sum + l.price, 0);
    // Cash on delivery: if this supplier ships the whole order, their courier collects all of it.
    const everything = bySupplier.size === 1 && lines.length === (order.items || []).length;
    made += db.prepare(`INSERT OR IGNORE INTO purchase_orders (token, merchant_id, supplier_id, order_id, order_ref, lines, ship_to, salla_ship, cod_amount, total, cost)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(crypto.randomBytes(16).toString("hex"), merchantId, supplierId, order.id,
      String(order.reference_id ?? order.id), JSON.stringify(lines), JSON.stringify(shipTo), JSON.stringify(sallaShip), cod ? (everything ? orderTotal : total) : null,
      total, lines.reduce((sum, l) => sum + l.cost, 0)).changes;
  }
  return made;
});

export function cancelOrder(merchantId, orderId) {
  // A supplier who already shipped keeps "shipped": the merchant has to sort that out with them.
  return db.prepare("UPDATE purchase_orders SET status = 'cancelled' WHERE merchant_id = ? AND order_id = ? AND status IN ('new', 'accepted', 'problem')")
    .run(merchantId, orderId).changes;
}

// ---------- 2. The supplier's link: what they see, and what they may do ----------

export function poByToken(token) {
  if (!/^[0-9a-f]{32}$/.test(String(token))) return null;
  return db.prepare("SELECT * FROM purchase_orders WHERE token = ?").get(token) ?? null;
}

export function supplierView(po) {
  const store = db.prepare("SELECT store_name FROM stores WHERE merchant_id = ?").get(po.merchant_id);
  const supplier = db.prepare("SELECT name FROM suppliers WHERE id = ?").get(po.supplier_id);
  return {
    store: store?.store_name ?? "", supplier: supplier?.name ?? "", order_ref: po.order_ref, status: po.status, note: po.note,
    lines: JSON.parse(po.lines).map((l) => ({ name: l.name, sku: l.sku, quantity: l.quantity, options: l.options, image: l.image })),
    ship_to: JSON.parse(po.ship_to), cod_amount: po.cod_amount,
    carrier: po.carrier, tracking_number: po.tracking_number, tracking_link: po.tracking_link, created_at: po.created_at,
  };
}

export function accept(po) {
  return db.prepare("UPDATE purchase_orders SET status = 'accepted' WHERE id = ? AND status = 'new'").run(po.id).changes;
}

export function reportProblem(po, note) {
  note = String(note || "").trim().slice(0, 300);
  if (note.length < 3 || !["new", "accepted"].includes(po.status)) return false;
  db.prepare("UPDATE purchase_orders SET status = 'problem', note = ? WHERE id = ?").run(note, po.id);
  return true;
}

export function markShipped(po, input) {
  if (!["new", "accepted", "problem"].includes(po.status)) return { error: "not_open" };
  const carrier = String(input.carrier || "").trim().slice(0, 60);
  const tracking = String(input.tracking_number || "").trim().replace(/\s+/g, "");
  let link = String(input.tracking_link || "").trim();
  if (carrier.length < 2 || !/^[A-Za-z0-9-]{4,40}$/.test(tracking)) return { error: "bad_tracking" };
  if (link && !/^https:\/\/[^\s<>"]{4,300}$/.test(link)) return { error: "bad_link" };
  db.prepare("UPDATE purchase_orders SET status = 'shipped', carrier = ?, tracking_number = ?, tracking_link = ?, note = '' WHERE id = ?")
    .run(carrier, tracking, link, po.id);
  return { ok: true };
}

// ---------- 3. Record the shipment on the Salla order, so the customer can track it ----------

export async function recordShipment(poId) {
  const po = db.prepare("SELECT * FROM purchase_orders WHERE id = ?").get(poId);
  const store = db.prepare("SELECT courier_id, store_email FROM stores WHERE merchant_id = ?").get(po.merchant_id);
  if (po.status !== "shipped") return;
  if (!store?.courier_id) {
    db.prepare("UPDATE purchase_orders SET sync_error = ? WHERE id = ?").run("no_courier", po.id);
    return;
  }
  try {
    if (!po.shipment_id) {
      const lines = JSON.parse(po.lines);
      const to = JSON.parse(po.ship_to), more = JSON.parse(po.salla_ship || "{}");
      const { data } = await sallaApi(po.merchant_id, "/shipments", { method: "POST", body: {
        order_id: po.order_id,
        courier_id: store.courier_id, // our own shipping company: an app can only create and update shipments under its own
        // Salla requires the full receiver: a customer with no email gets the store's, so the shipment still goes through.
        ship_to: {
          name: to.name, email: more.email || store.store_email, phone: to.phone, country: more.country, city: to.city,
          address_line: to.address, street_number: more.street_number, block: more.block, postal_code: to.postal_code,
          ...(more.short_address ? { short_address: more.short_address } : {}),
          ...(more.geo ? { geo_coordinates: { lat: more.geo.lat, lng: more.geo.lng } } : {}),
        },
        // The supplier's own warehouse isn't in Salla, so the store's branch stands in as the origin.
        ship_from: { type: "branch", branch_id: more.branch_id },
        shipment_type: "shipment",
        payment_method: po.cod_amount != null ? "cod" : "pre_paid",
        ...(po.cod_amount != null ? { cash_on_delivery: { amount: po.cod_amount, currency: "SAR" } } : {}),
        external_company_name: po.carrier, // the courier the supplier really used
        packages: lines.map((l) => ({
          item_id: l.item_id, name: l.name, sku: l.sku || String(l.product_id), quantity: l.quantity, // Salla requires a SKU
          price: { amount: l.quantity ? l.price / l.quantity : l.price, currency: "SAR" },
          weight: { value: l.weight || 0.5, units: "kg" },
        })),
      } });
      db.prepare("UPDATE purchase_orders SET shipment_id = ? WHERE id = ?").run(data.id, po.id);
      po.shipment_id = data.id;
    }
    // The tracking number and link are what the customer sees on their order.
    await sallaApi(po.merchant_id, `/shipments/${po.shipment_id}`, { method: "PUT", body: {
      shipment_number: po.tracking_number, tracking_number: po.tracking_number, status: "in_transit",
      external_company_name: po.carrier, ...(po.tracking_link ? { tracking_link: po.tracking_link } : {}),
    } });
    db.prepare("UPDATE purchase_orders SET sync_error = NULL WHERE id = ?").run(po.id);
  } catch (err) {
    // Keep the supplier's tracking. The merchant sees why and can try again from the dashboard.
    db.prepare("UPDATE purchase_orders SET sync_error = ? WHERE id = ?").run(String(err.message).slice(0, 300), po.id);
  }
}
