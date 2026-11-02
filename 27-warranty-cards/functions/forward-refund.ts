export default async (context:OrderRefundedEvent): Promise<Resp> => {
  // An App Function on order.refunded: tells your server which products were refunded, so their
  // warranty cards are voided.
  const SERVER_URL = "https://your-server.example.com"; // your server, no slash at the end

  const refund = context.payload.properties;
  const secret = context.settings?.sync_secret;
  if (!secret) {
    return Resp.error().setStatus(412).setMessage("sync_secret missing");
  }

  // A refund can return some products and keep others: only the returned ones lose their warranty.
  const body = JSON.stringify({
    merchant_id: context.merchant.id,
    order_id: String(refund.order_id),
    product_ids: (refund.products || []).map((p) => Number(p.product_id)),
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(SERVER_URL + "/salla/refunds", {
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
    return Resp.success().setData({ order_id: String(refund.order_id), voided: Number(result.voided) || 0 });
  } catch (err) {
    return Resp.error().setStatus(504).setMessage("server unreachable");
  } finally {
    clearTimeout(timer);
  }
};
