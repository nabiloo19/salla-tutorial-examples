export default async (context:CommunicationEvent): Promise<Resp> => {
  // Store SMS: an App Function on communication.sms.send. Once the merchant picks this app as the
  // store's SMS sender, Salla runs it for every SMS the store sends: order updates, cart reminders,
  // campaigns and the one-time login codes. data.notifiable holds the numbers, data.type why Salla
  // is sending it, and data.content the ready text. The provider key and sender names are the
  // merchant's app settings.
  // Your SMS provider's "send message" endpoint. Fixed in code, never taken from settings.
  const PROVIDER_URL = "https://YOUR-TUNNEL.trycloudflare.com/v1/messages";

  const { payload, settings } = context;
  const { notifiable, type, content } = payload.data;
  const apiKey = String(settings?.sms_api_key || "").trim();
  const senderLocal = String(settings?.sender_local || "").trim();
  const senderIntl = String(settings?.sender_intl || "").trim() || senderLocal;

  if (!apiKey || !senderLocal) {
    return Resp.error().setMessage("SMS settings are incomplete").setStatus(422);
  }

  // Login codes: one fast try. A customer is waiting on the login screen.
  // Store messages: a longer wait and one retry.
  const isLoginCode = type === "auth.otp.verification";
  const timeoutMs = isLoginCode ? 5000 : 8000;
  const attempts = isLoginCode ? 1 : 2;

  // How many SMS parts the text costs. Arabic needs Unicode: 70 characters
  // in one SMS, 67 per part when it is split. Plain Latin text: 160 and 153.
  const gsm = "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
  const gsmExtra = "^{}\\[~]|€";
  let gsmLength = 0;
  let isUnicode = false;
  for (const ch of content) {
    if (gsm.indexOf(ch) >= 0) gsmLength += 1;
    else if (gsmExtra.indexOf(ch) >= 0) gsmLength += 2;
    else { isUnicode = true; break; }
  }
  const length = isUnicode ? content.length : gsmLength;
  const single = isUnicode ? 70 : 160;
  const perPart = isUnicode ? 67 : 153;
  const parts = length <= single ? 1 : Math.ceil(length / perPart);

  let sent = 0;
  for (const to of notifiable || []) {
    const isSaudi = /^(\+|00)?966/.test(to);
    const body = JSON.stringify({ from: isSaudi ? senderLocal : senderIntl, to, text: content });

    for (let attempt = 1; attempt <= attempts; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let status = 0;
      try {
        const res = await fetch(PROVIDER_URL, {
          method: "POST",
          signal: controller.signal,
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body,
        });
        status = res.status;
      } catch (err) {
        status = 0; // timed out or the network failed
      } finally {
        clearTimeout(timer);
      }
      if (status >= 200 && status < 300) { sent += 1; break; }
      // Only retry when the provider may recover: a timeout or a 5xx.
      if (status > 0 && status < 500) break;
    }
  }

  const total = (notifiable || []).length;
  // Log what helps debugging, never a phone number, the text or a code.
  console.log("sms", { type, sent, of: total, parts });

  if (total > 0 && sent === total) {
    return Resp.success().setData({ type, sent, parts });
  }
  return Resp.error().setMessage(`SMS delivery failed (${sent} of ${total} sent)`).setStatus(502);
};
