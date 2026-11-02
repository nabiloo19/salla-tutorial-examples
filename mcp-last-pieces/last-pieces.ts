export default async (context: Order): Promise<Resp> => {
  // Last Pieces: an App Function on order.created. After each sale, every product in the order that
  // has 1, 2 or 3 pieces left gets a badge saying so ("آخر قطعة", "آخر قطعتين", "آخر 3 قطع").
  // Calls to api.salla.dev need no Authorization header here: Salla signs them for this store.
  const order = context.payload.data;
  const headers = { Accept: "application/json", "Content-Type": "application/json" };
  const api = "https://api.salla.dev/admin/v2/products";

  for (const item of order.items || []) {
    const id = item.product?.id;
    if (!id) continue;

    // Read the product's stock after this sale
    const res = await fetch(`${api}/${id}`, { headers });
    if (!res.ok) continue;
    const product = (await res.json()).data;
    if (product.unlimited_quantity) continue;

    // Leave the merchant's own promotion titles alone
    const current = String(product.promotion?.title || "");
    if (current !== "" && !current.startsWith("آخر ")) continue;

    // Anything more than 3 left clears our badge (an empty promotion title).
    const left = product.quantity;
    const wanted = left === 1 ? "آخر قطعة" : left === 2 ? "آخر قطعتين" : left === 3 ? "آخر 3 قطع" : "";
    if (wanted === current) continue;

    await fetch(`${api}/${id}`, { method: "PUT", headers, body: JSON.stringify({ promotion_title: wanted }) });
  }
  return Resp.success();
};
