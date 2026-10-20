// customers.js
export async function applyCustomerEvent(evt) {
  const { event, merchant, created_at, data: c } = evt;
  if (!["customer.created", "customer.updated", "customer.login"].includes(event)) return;

  const contact = {
    external_id: `salla:${merchant}:${c.id}`,   // one contact per customer per store
    first_name: c.first_name,
    last_name: c.last_name,
    email: c.email || undefined,
    phone: c.mobile ? `${c.mobile_code ?? ""}${c.mobile}` : undefined,
    city: c.city,
    country: c.country_code,
  };
  if (event === "customer.login") contact.last_seen_at = created_at;

  const r = await fetch(`${process.env.CRM_URL}/contacts/upsert`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.CRM_KEY}` },
    body: JSON.stringify(contact),
  });
  if (!r.ok) throw new Error(`CRM HTTP ${r.status}`);
}
