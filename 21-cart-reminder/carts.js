// carts.js
// One waiting reminder per customer per store. Timers live in memory: a restart forgets them,
// so a real app should store when each reminder is due and check on a schedule.
const pending = new Map(); // key: `${merchant}:${customerId}` -> timer
const WAIT_MINUTES = Number(process.env.WAIT_MINUTES ?? 60);

export function applyCartEvent(evt) {
  const { event, merchant, data } = evt;

  if (event === "abandoned.cart") {
    const customerId = data.customer?.id;
    if (!customerId || !data.customer?.email || !data.checkout_url) return; // no way to reach the customer
    const k = `${merchant}:${customerId}`;
    if (pending.has(k)) return;                      // one reminder per customer at a time

    // updated_at is the customer's last activity, in the store's time zone (Asia/Riyadh).
    // age_in_minutes counts from when the cart was first created, which can be days earlier.
    const lastActivity = Date.parse(String(data.updated_at?.date ?? "").slice(0, 19).replace(" ", "T") + "+03:00");
    const idleMinutes = Number.isNaN(lastActivity) ? 0 : (Date.now() - lastActivity) / 60_000;
    const delay = Math.max(0, WAIT_MINUTES - idleMinutes) * 60_000;
    pending.set(k, setTimeout(() => {
      pending.delete(k);
      sendReminder(merchant, data).catch((err) => console.error("reminder failed:", err.message));
    }, delay));
  }

  // The customer ordered: no reminder needed.
  if (event === "order.created") {
    const k = `${merchant}:${data.customer?.id}`;
    clearTimeout(pending.get(k));
    pending.delete(k);
  }
}

// Everything from the store is escaped before it goes into the HTML
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

// checkout_url takes the customer straight back to their cart. Sent with Resend's email API.
async function sendReminder(merchant, cart) {
  const firstName = String(cart.customer.name || "").split(" ")[0];
  const count = (cart.items || []).reduce((n, i) => n + Number(i.quantity || 0), 0);
  const total = `${cart.total.amount} ${cart.total.currency}`;
  const items = count === 1 ? "منتجًا واحدًا" : count === 2 ? "منتجين" : count <= 10 ? `${count} منتجات` : `${count} منتجًا`;
  const html = `<!doctype html>
<html dir="rtl" lang="ar"><body style="margin:0;background:#f8f8f8;font-family:Tahoma,Arial,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 0"><tr><td align="center">
    <table role="presentation" width="520" cellpadding="0" cellspacing="0" style="max-width:520px;width:100%;background:#fff;border-radius:12px;overflow:hidden">
      <tr><td align="center" style="padding:32px 32px 8px;font-size:40px">🛒</td></tr>
      <tr><td align="center" style="padding:0 32px;font-size:20px;font-weight:700;color:#004d5b">${esc(firstName)}، سلتك بانتظارك</td></tr>
      <tr><td align="center" style="padding:12px 32px 0;font-size:15px;line-height:1.9;color:#1f2937">
        تركت ${esc(items)} في سلتك بقيمة <b>${esc(total)}</b>.<br>أكمل طلبك قبل أن تنفد الكمية.
      </td></tr>
      <tr><td align="center" style="padding:24px"><a href="${esc(cart.checkout_url)}" style="display:inline-block;background:#004d5b;color:#fff;text-decoration:none;font-weight:700;padding:12px 32px;border-radius:8px">أكمل طلبك</a></td></tr>
      <tr><td style="padding:16px 32px 24px;font-size:12px;color:#6b7280;border-top:1px solid #e5e7eb;text-align:center">وصلتك هذه الرسالة لأنك أضفت منتجات إلى سلتك. لا تريد تذكيرات؟ رُدّ على هذه الرسالة وسنتوقف.</td></tr>
    </table>
  </td></tr></table>
</body></html>`;

  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.FROM_EMAIL,
      to: cart.customer.email,
      subject: "سلتك بانتظارك",
      html,
      text: `${firstName}، تركت ${items} في سلتك بقيمة ${total}. أكمل طلبك: ${cart.checkout_url}`,
    }),
  });
  if (!r.ok) throw new Error(`Email HTTP ${r.status}`);
}
