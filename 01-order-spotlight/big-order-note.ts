export default async (context: Order): Promise<Resp> => {
  const order = context.payload.data;
  const total = Number(order.amounts?.total?.amount ?? 0);
  const minTotal = Number(context.settings?.min_total ?? 500);
  if (total < minTotal) return Resp.success();

  const note = String(context.settings?.note || "طلب كبير: راجعه قبل الشحن");
  const res = await fetch(`https://api.salla.dev/admin/v2/orders/${order.id}/histories`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ note: `${note} (${total} ${order.amounts?.total?.currency ?? ""})` }),
  });
  if (!res.ok) return Resp.error().setStatus(res.status).setMessage("Couldn't add the note");
  return Resp.success();
};
