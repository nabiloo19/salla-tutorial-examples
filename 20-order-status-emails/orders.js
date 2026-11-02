// orders.js
const history = new Map(); // key: `${merchant}:${orderId}` -> [{ slug, at }]
const handled = new Set(); // deliveries already processed (use a database table in production)
// Only these statuses email the team. Status slugs are stable; the names merchants see can be renamed.
const ANNOUNCE = new Set(["completed", "canceled", "restored"]); // restored = refunded

export async function applyOrderEvent(evt) {
  const { event, merchant, created_at } = evt;
  // order.status.updated wraps the order; order.cancelled and order.refunded send it directly
  let order;
  if (event === "order.status.updated") order = evt.data.order;
  else if (event === "order.cancelled" || event === "order.refunded") order = evt.data;
  else return;
  const slug = order?.status?.slug; // the same stable slug in all three events
  if (!order?.id || !slug) return;

  // One delivery = this order, this event, this moment. A retry has the same created_at.
  const delivery = `${merchant}:${order.id}:${event}:${created_at}`;
  if (handled.has(delivery)) return; // a retry of a delivery we already handled
  handled.add(delivery);

  const k = `${merchant}:${order.id}`;
  const list = history.get(k) ?? [];
  // One status change can arrive twice: order.status.updated and order.cancelled both report a cancel.
  if (list.at(-1)?.slug === slug) return; // the same change reported by a second event
  list.push({ slug, at: created_at });
  history.set(k, list);

  if (ANNOUNCE.has(slug)) await emailTeam(order, slug);
}

const LABELS = {
  completed: { ar: "تم التنفيذ", color: "#00b259" },
  canceled: { ar: "ملغي", color: "#f5434a" },
  restored: { ar: "مسترجع", color: "#d97706" },
};

// Everything from the store is escaped before it goes into the HTML
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

// A small branded HTML email (inline styles, so every mail app shows it), sent with Resend's API.
async function emailTeam(order, slug) {
  const label = LABELS[slug];
  const number = order.reference_id ?? order.id;
  const total = order.amounts?.total;
  const customer = [order.customer?.first_name, order.customer?.last_name].filter(Boolean).join(" ");
  const html = `<!doctype html>
<html dir="rtl" lang="ar"><body style="margin:0;background:#f8f8f8;font-family:Tahoma,Arial,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 0"><tr><td align="center">
    <table role="presentation" width="520" cellpadding="0" cellspacing="0" style="max-width:520px;width:100%;background:#fff;border-radius:12px;overflow:hidden">
      <tr><td style="background:${label.color};height:6px"></td></tr>
      <tr><td style="padding:28px 32px 8px;text-align:right">
        <span style="display:inline-block;background:${label.color}1a;color:${label.color};font-weight:700;font-size:13px;padding:4px 12px;border-radius:999px">${label.ar}</span>
        <div style="margin-top:12px;font-size:22px;font-weight:700;color:#004d5b">الطلب #${esc(number)}</div>
      </td></tr>
      <tr><td style="padding:8px 32px 0;text-align:right;font-size:15px;line-height:2;color:#1f2937">
        ${total ? `💰 الإجمالي: <b>${esc(total.amount)} ${esc(total.currency)}</b><br>` : ""}
        ${customer ? `👤 العميل: ${esc(customer)}<br>` : ""}
      </td></tr>
      ${order.urls?.admin ? `<tr><td align="center" style="padding:24px"><a href="${esc(order.urls.admin)}" style="display:inline-block;background:#004d5b;color:#fff;text-decoration:none;font-weight:700;padding:12px 32px;border-radius:8px">فتح الطلب في سلة</a></td></tr>` : ""}
      <tr><td style="padding:16px 32px 24px;font-size:12px;color:#6b7280;border-top:1px solid #e5e7eb;text-align:right">وصلك هذا التنبيه لأن تطبيق تتبع الطلبات يراقب حالات طلبات متجرك.</td></tr>
    </table>
  </td></tr></table>
</body></html>`;

  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.FROM_EMAIL,
      to: process.env.TEAM_EMAIL,
      subject: `الطلب #${number}: ${label.ar}`,
      html,
      text: `الطلب #${number}: ${label.ar}${total ? ` · ${total.amount} ${total.currency}` : ""}${order.urls?.admin ? `\n${order.urls.admin}` : ""}`,
    }),
  });
  if (!r.ok) throw new Error(`Email HTTP ${r.status}`);
}

export const historyFor = (merchant, orderId) => history.get(`${merchant}:${orderId}`) ?? [];
