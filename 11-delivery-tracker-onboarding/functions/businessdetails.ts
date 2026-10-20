export default async (context: Onboarding): Promise<Resp> => {
  const SERVER_URL = "https://your-server.example.com"; // your server, no slash at the end

  const { fields } = context.payload.data;
  // A choice arrives as a list of { label, value }, such as [{ "label": "تجزئة", "value": "retail" }]
  const choice = Array.isArray(fields.business_type) ? (fields.business_type[0] || {}).value : fields.business_type;
  const orders = Number(fields.daily_orders);
  const errors: { [field: string]: string[] } = {};

  if (["retail", "food", "services"].indexOf(String(choice)) === -1) errors.business_type = ["اختر نوع النشاط"];
  if (!(orders >= 1 && orders <= 100000 && orders % 1 === 0)) errors.daily_orders = ["أدخل رقمًا صحيحًا من 1 إلى 100000"];
  if (Object.keys(errors).length) return Resp.error().setStatus(422).setFields("راجع الحقول المظللة", errors);

  const secret = context.settings?.function_secret;
  if (!secret) return Resp.error().setStatus(503).setMessage("نجهز التطبيق لمتجرك، احفظ الخطوة مرة أخرى بعد لحظات");

  // This step is required, so the merchant continues only once it's saved.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    const res = await fetch(SERVER_URL + "/onboarding/businessdetails", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + secret },
      body: JSON.stringify({ merchant: context.merchant.id, business_type: choice, daily_orders: orders }),
      signal: controller.signal,
    });
    if (!res.ok) return Resp.error().setStatus(503).setMessage("تعذر الحفظ الآن، حاول مرة أخرى");
  } catch {
    return Resp.error().setStatus(503).setMessage("تعذر الحفظ الآن، حاول مرة أخرى");
  } finally {
    clearTimeout(timer);
  }
  return Resp.success();
};
