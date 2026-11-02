export default async (context: Product): Promise<Resp> => {
  // New Arrival Badge: an App Function on product.created. Every new product gets a badge
  // (its promotion title) that customers see on the product card, for example "وصل حديثًا".
  // context.payload.data is the new product; context.settings.badge_text is the merchant's text.
  const product = context.payload.data;
  const badge = String(context.settings?.badge_text || "وصل حديثًا").slice(0, 30);

  // Don't overwrite a promotion title the merchant wrote themselves
  if (product.promotion?.title) {
    return Resp.success().setData({ badged: false, reason: "has its own promotion title" });
  }

  // Give up after 5 seconds. (The editor's type check has no AbortSignal.timeout, so use a controller.)
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    // No Authorization header: inside an App Function, Salla adds it for you.
    const res = await fetch(`https://api.salla.dev/admin/v2/products/${product.id}`, {
      method: "PUT",
      signal: controller.signal,
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ promotion_title: badge }),
    });
    if (!res.ok) {
      console.log("Could not add the badge, HTTP", res.status);
      return Resp.error().setStatus(res.status).setMessage("Could not add the badge");
    }
    console.log("Badged product", product.id, "with", badge);
    return Resp.success().setData({ badged: true, product_id: product.id });
  } catch (err) {
    return Resp.error().setStatus(504).setMessage("Timed out adding the badge");
  } finally {
    clearTimeout(timer);
  }
};
