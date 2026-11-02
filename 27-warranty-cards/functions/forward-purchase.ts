export default async (context: OrderCompletedEvent): Promise<Resp> => {
  // An App Function on order.completed: Salla runs it when an order is completed. It sends the
  // order's products in the covered categories (the warranty_categories setting) to your server,
  // which issues the cards. Only the customer's first name and email leave Salla.
  const SERVER_URL = "https://your-server.example.com"; // your server, no slash at the end

  const order = context.payload.properties;
  const settings = context.settings || {};
  const secret = settings.sync_secret;
  if (!secret) {
    // The store hasn't got its secret yet, so there's no safe way to send.
    return Resp.error().setStatus(412).setMessage("sync_secret missing");
  }

  // Which products get a warranty? The merchant lists categories in the app settings.
  // An empty list means every product. "،" is the Arabic comma.
  const covered = String(settings.warranty_categories || "")
    .split(/[,،]/)
    .map((c: string) => c.trim().toLowerCase())
    .filter((c: string) => c.length > 0);
  const items = (order.products || [])
    .filter((p) => covered.length === 0 || covered.indexOf(String(p.category || "").trim().toLowerCase()) !== -1)
    .map((p) => ({
      product_id: Number(p.product_id),
      name: String(p.name || ""),
      image: String(p.image_url || ""),
      url: String(p.url || ""),
      quantity: Number(p.quantity) || 1,
    }));
  if (items.length === 0) {
    return Resp.success().setData({ order_id: String(order.order_id), warranties: 0 }); // nothing covered in this order
  }

  // The card goes to the buyer, so send their first name and email. Nothing else about them.
  const buyer = context.payload.context?.traits;
  const body = JSON.stringify({
    merchant_id: context.merchant.id,
    order_id: String(order.order_id),
    months: Math.min(60, Math.max(1, Number(settings.warranty_months) || 12)),
    customer: { first_name: String(buyer?.first_name || ""), email: String(buyer?.email || "") },
    items,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(SERVER_URL + "/salla/purchases", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + secret },
      body,
      signal: controller.signal,
    });
    if (!res.ok) {
      console.log("server answered", res.status);
      return Resp.error().setStatus(502).setMessage("server " + res.status);
    }
    const result = await res.json();
    return Resp.success().setData({ order_id: String(order.order_id), warranties: Number(result.created) || 0 });
  } catch (err) {
    return Resp.error().setStatus(504).setMessage("server unreachable");
  } finally {
    clearTimeout(timer);
  }
};
