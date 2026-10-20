export default async (context: Shipments): Promise<Resp> => {
  const COURIER_API = "https://YOUR-COURIER-DOMAIN/v1/salla/shipments";
  const COURIER_KEY = "PASTE_YOUR_COURIER_API_KEY";
  const s = context.payload.data;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    const res = await fetch(`${COURIER_API}/${s.id}/cancel`, {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json", "X-Courier-Key": COURIER_KEY },
      body: JSON.stringify({ merchant_id: context.merchant.id }),
    });
    const out: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      const message = typeof out?.message === "string" ? out.message : "تعذر إلغاء الشحنة لدى مندوب الحي.";
      return Resp.error().setMessage(message).setStatus(res.status);
    }
    return Resp.success().setData({});
  } catch (e) {
    return Resp.error().setMessage("مندوب الحي لم يرد في الوقت المحدد. حاول الإلغاء مرة أخرى.").setStatus(504);
  } finally {
    clearTimeout(timer);
  }
};
