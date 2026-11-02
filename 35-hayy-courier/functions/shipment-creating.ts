export default async (context: Shipments): Promise<Shipment> => {
  // shipment.creating: Salla runs this when the merchant creates a label with Hayy Courier.
  // It's synchronous: the merchant waits, and the whole function has 5 seconds. It sends the
  // shipment to the courier's server and returns the AWB, tracking link, PDF label and cost,
  // which Salla shows on the order. Shipping functions get no app settings, so the courier's
  // address and key are written here.
  const COURIER_API = "https://YOUR-COURIER-DOMAIN/v1/salla/shipments";
  const COURIER_KEY = "PASTE_YOUR_COURIER_API_KEY";
  const s = context.payload.data; // type is "shipment" or "return"

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000); // the whole function has 5 seconds
  try {
    const res = await fetch(COURIER_API, {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json", "X-Courier-Key": COURIER_KEY },
      body: JSON.stringify({
        merchant_id: context.merchant.id,
        salla_shipment_id: s.id,
        order_reference: s.order_reference_id,
        kind: s.type,
        payment_method: s.payment_method,
        cod_amount: s.cash_on_delivery?.amount ?? 0,
        boxes: s.meta?.policy_options?.boxes ?? 1,
        description: s.description,
        ship_from: s.ship_from, // Salla already swaps sender and receiver for returns
        ship_to: s.ship_to,
      }),
    });
    const out: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      return Shipment.error(typeof out?.message === "string" ? out.message : "تعذر إنشاء البوليصة لدى مندوب الحي.");
    }
    if (typeof out?.awb !== "string" || typeof out?.label_url !== "string") {
      return Shipment.error("وصل رد غير مكتمل من مندوب الحي. حاول مرة أخرى.");
    }
    return Shipment.success()
      .setShipmentNumber(out.awb)
      .setTrackingNumber(out.awb)
      .setTrackingLink(out.tracking_url)
      .setPdfLabel(out.label_url)
      .setCost(Number(out.cost))
      .setStatus(ShipmentStatusEnum.IN_PROGRESS)
      .setStatusNote(out.status_note);
  } catch (e) {
    return Shipment.error("مندوب الحي لم يرد في الوقت المحدد. حاول مرة أخرى بعد لحظات.");
  } finally {
    clearTimeout(timer);
  }
};
