export default async (context: Order): Promise<Resp> => {
  // Order Spotlight: an App Function on order.created. Salla runs it inside Salla for every new
  // order, with no server. Orders at or above the merchant's minimum get a note on the order,
  // so the team reviews them before shipping.
  // context.payload.data is the order; context.settings holds the app's settings (min_total, note).
  const order = context.payload.data;
  const total = Number(order.amounts?.total?.amount ?? 0);
  const minTotal = Number(context.settings?.min_total ?? 500);
  if (total < minTotal) return Resp.success();

  const note = String(context.settings?.note || "طلب كبير: راجعه قبل الشحن");
  // Add the note to the order's history. No Authorization header: inside an App Function,
  // Salla signs Merchant API calls for this store.
  const res = await fetch(`https://api.salla.dev/admin/v2/orders/${order.id}/histories`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ note: `${note} (${total} ${order.amounts?.total?.currency ?? ""})` }),
  });
  // Resp is the response builder Salla provides; the result shows in the function's logs.
  if (!res.ok) return Resp.error().setStatus(res.status).setMessage("Couldn't add the note");
  return Resp.success();
};
