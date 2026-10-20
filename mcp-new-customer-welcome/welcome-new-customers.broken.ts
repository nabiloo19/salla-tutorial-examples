export default async (context: Order): Promise<Resp> => {
  const order = context.payload.data;
  const customerId = order.customer?.id;
  if (!customerId) return Resp.success();

  const headers = { Accept: "application/json", "Content-Type": "application/json" };
  const base = "https://api.salla.dev/admin/v2";
  const GROUP = "عملاء جدد";

  // A new customer has no orders other than this one
  const orders = await fetch(`${base}/orders?customer_id=${customerId}&per_page=5`, { headers });
  if (!orders.ok) return Resp.error().setStatus(orders.status).setMessage("Couldn't read the customer's orders");
  const others = ((await orders.json()).data || []).filter((o: { id: number }) => o.id !== order.id);
  if (others.length > 0) return Resp.success();

  // Find the New customers group, or create it the first time
  const list = await fetch(`${base}/customers/groups`, { headers });
  if (!list.ok) return Resp.error().setStatus(list.status).setMessage("Couldn't read customer groups");
  const groups: { id: number; name: string }[] = (await list.json()).data || [];
  let groupId = groups.find((g) => g.name === GROUP)?.id;
  if (!groupId) {
    const made = await fetch(`${base}/customers/groups`, { method: "POST", headers, body: JSON.stringify({ name: GROUP }) });
    if (!made.ok) return Resp.error().setStatus(made.status).setMessage("Couldn't create the group");
    groupId = (await made.json()).data?.id;
  }

  // Add the customer to it
  const added = await fetch(`${base}/customers/groups/add_customers`, {
    method: "POST",
    headers,
    body: JSON.stringify({ group_id: groupId, customer_ids: [customerId] }),
  });
  if (!added.ok) return Resp.error().setStatus(added.status).setMessage("Couldn't add the customer");
  return Resp.success();
};
