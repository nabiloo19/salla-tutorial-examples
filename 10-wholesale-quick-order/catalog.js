// Turns Merchant API products into rows for the quick order table.
// One row per product, one "line" per variant (or one line for a product without options).

const amountOf = (price) => Number(price?.amount ?? price ?? 0);

// null means "no limit": unlimited stock, or no per-order maximum
const stockOf = (unlimited, quantity) => (unlimited ? null : Math.max(0, Number(quantity) || 0));

export function toRow(p) {
  if ((p.type && p.type !== "product") || (p.status && p.status !== "sale")) return null; // services, codes and bookings need their own flow

  const row = {
    id: p.id,
    name: String(p.name || ""),
    image: p.thumbnail || p.main_image || p.images?.[0]?.url || "",
    url: p.url || "",
    max_per_order: Number(p.maximum_quantity_per_order) > 0 ? Number(p.maximum_quantity_per_order) : null,
    lines: [],
  };

  const options = Array.isArray(p.options) ? p.options : [];
  if (options.length === 0) {
    row.lines.push({ key: String(p.id), label: "", options: null, price: amountOf(p.price), stock: stockOf(p.unlimited_quantity, p.quantity) });
    return row;
  }

  // Every option must be a list of choices that the variants (skus) point to.
  // Text or file options can't be typed into a table, so those products are left out.
  const skus = Array.isArray(p.skus) ? p.skus : [];
  if (skus.length === 0 || options.some((o) => !Array.isArray(o.values) || o.values.length === 0)) return null;

  for (const sku of skus) {
    const picked = (sku.related_option_values || []).map(Number);
    const chosen = {};
    const labels = [];
    for (const option of options) {
      const value = option.values.find((v) => picked.includes(Number(v.id)));
      if (!value) return null; // a variant we can't map: skip the whole product
      chosen[option.id] = value.id; // the cart wants { option id: option value id }
      labels.push(String(value.name));
    }
    row.lines.push({
      key: `${p.id}-${sku.id}`,
      label: labels.join(" / "),
      options: chosen,
      price: amountOf(sku.price ?? p.price),
      stock: stockOf(sku.unlimited_quantity, sku.stock_quantity),
    });
  }
  return row;
}

export function toRows(products) {
  return products.map(toRow).filter((row) => row && row.lines.length > 0);
}
