export default async (context: CommunicationEvent): Promise<Resp> => {
  // WhatsApp Confirm: an App Function on communication.whatsapp.send. Once the merchant picks this
  // app as the store's WhatsApp sender, Salla runs it for every WhatsApp message the store sends:
  // order confirmations, shipping updates, login codes. data.notifiable holds the phone numbers and
  // data.content the ready text. In live mode it sends through the merchant's own WhatsApp
  // Business number (Meta's Cloud API); in preview mode it only shows the message in the app's inbox.
  // It reports each message to your server, which keeps the inbox the dashboard page shows.
  // Your server, and the same FUNCTION_KEY you put in its .env file.
  const APP_URL = "https://YOUR-APP-HOST";
  const FUNCTION_KEY = "PASTE-YOUR-FUNCTION-KEY";

  const { merchant, data } = context.payload;
  const settings = context.settings ?? {};
  const live = settings.wa_mode === "live";

  // WhatsApp wants international numbers as digits only, for example 9665XXXXXXXX.
  const recipients = (data.notifiable ?? [])
    .map((phone) => String(phone).replace(/\D/g, ""))
    .filter((phone) => phone.length >= 8);
  const masked = recipients.map((phone) => `${phone.slice(0, 5)}•••${phone.slice(-3)}`);

  if (!data.content || recipients.length === 0) {
    return Resp.success().setData({ skipped: true });
  }

  // Tell your server about the message. In preview mode it gets the text, in live mode only counts.
  const report = async (extra: object): Promise<boolean> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(`${APP_URL}/inbox`, {
        method: "POST",
        signal: controller.signal,
        headers: { Authorization: `Bearer ${FUNCTION_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ merchant, type: data.type, entity: data.entity ?? null, to: masked, ...extra }),
      });
      return res.ok;
    } catch (err) {
      return false;
    } finally {
      clearTimeout(timer);
    }
  };

  // Preview mode: nothing reaches the customer.
  if (!live) {
    const ok = await report({ mode: "preview", content: data.content });
    return ok
      ? Resp.success().setData({ mode: "preview" })
      : Resp.error().setMessage("Preview inbox is not reachable.").setStatus(502);
  }

  // Live mode: send Salla's message through the merchant's WhatsApp Business number.
  const phoneNumberId = String(settings.wa_phone_number_id ?? "").trim();
  const accessToken = String(settings.wa_access_token ?? "").trim();
  if (!/^\d+$/.test(phoneNumberId) || !accessToken) {
    await report({ mode: "live", sent: 0, failed: recipients.length });
    return Resp.error().setMessage("WhatsApp is not set up for this store.").setStatus(422);
  }

  // A template variable can't hold line breaks or long runs of spaces, so flatten the text.
  const text = data.content.replace(/\s*\n+\s*/g, " | ").replace(/\s{2,}/g, " ").trim().slice(0, 900);

  const results = await Promise.all(recipients.map(async (to) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(`https://graph.facebook.com/v23.0/${phoneNumberId}/messages`, {
        method: "POST",
        signal: controller.signal,
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to,
          type: "template",
          template: {
            name: String(settings.wa_template_name || "store_update"),
            language: { code: settings.wa_template_language === "en" ? "en" : "ar" },
            components: [{ type: "body", parameters: [{ type: "text", text }] }],
          },
        }),
      });
      if (!res.ok) console.log(`WhatsApp refused a ${data.type} message: HTTP ${res.status}`);
      return res.ok;
    } catch (err) {
      console.log(`WhatsApp timed out for a ${data.type} message`);
      return false;
    } finally {
      clearTimeout(timer);
    }
  }));

  const sent = results.filter(Boolean).length;
  await report({ mode: "live", sent, failed: results.length - sent });

  return sent > 0
    ? Resp.success().setData({ mode: "live", sent })
    : Resp.error().setMessage("WhatsApp delivery failed.").setStatus(502);
};
