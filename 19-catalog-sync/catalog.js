// catalog.js
// The copy of each store's products, in memory for the tutorial: it's empty after a restart.
// Swap the Map for a database table to keep it.
const catalog = new Map(); // key: `${merchant}:${productId}`

const key = (merchant, id) => `${merchant}:${id}`;

export function applyProductEvent(evt) {
  const { event, merchant, data } = evt;
  const k = key(merchant, data.id);
  const current = catalog.get(k) ?? { id: data.id };

  switch (event) {
    case "product.created":
      catalog.set(k, {
        id: data.id,
        name: data.name,
        sku: data.sku,
        price: data.price?.amount,
        currency: data.price?.currency,
        quantity: data.quantity,
        status: data.status,
      });
      break;

    // This event sends the new price as a plain number, not the { amount, currency } object of product.created.
    case "product.price.updated":
      catalog.set(k, { ...current, price: data.price, currency: data.currency });
      break;

    case "product.status.updated":
      if (data.status === "deleted") catalog.delete(k);
      else catalog.set(k, { ...current, status: data.status });
      break;

    // Fires when stock drops to the product's low-stock alert level (notify_quantity), if one is set.
    case "product.quantity.low":
      catalog.set(k, { ...current, quantity: data.quantity, lowStock: true });
      break;

    case "product.deleted":
      catalog.delete(k);
      break;
  }
}

export function productsFor(merchant) {
  return [...catalog.entries()]
    .filter(([k]) => k.startsWith(`${merchant}:`))
    .map(([, v]) => v);
}
