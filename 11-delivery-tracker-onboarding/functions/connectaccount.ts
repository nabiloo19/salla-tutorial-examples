export default async (context: Onboarding): Promise<Resp> => {
  // The "connectaccount" onboarding step's App Function. Salla runs it when the merchant presses Next on
  // that step, right after installing the app. context.payload.data.fields holds the step's form values.
  // It checks the email and key format, then asks your server whether they belong to a real account.
  // Resp.error().setStatus(422).setFields(...) shows a message under each field and keeps the merchant
  // on the step; Resp.success() lets them continue. Everything must be inside this function.
  const SERVER_URL = "https://your-server.example.com"; // your server, no slash at the end

  const { fields } = context.payload.data;
  const errors: { [field: string]: string[] } = {};
  const email = String(fields.account_email || "").trim();
  const apiKey = String(fields.api_key || "").trim();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.account_email = ["أدخل بريدًا إلكترونيًا صحيحًا"];
  if (apiKey.length < 20) errors.api_key = ["المفتاح غير مكتمل"];
  if (Object.keys(errors).length) return Resp.error().setStatus(422).setFields("راجع الحقول المظللة", errors);

  // Written by your server when the store installed the app. It proves to your server which store this is.
  const secret = context.settings?.function_secret;
  if (!secret) return Resp.error().setStatus(503).setMessage("نجهز التطبيق لمتجرك، احفظ الخطوة مرة أخرى بعد لحظات");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    const res = await fetch(SERVER_URL + "/onboarding/connectaccount", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + secret },
      body: JSON.stringify({ merchant: context.merchant.id, email, api_key: apiKey }),
      signal: controller.signal,
    });
    if (res.status === 422) {
      return Resp.error().setStatus(422).setFields("لم نقبل المفتاح", { api_key: ["هذا المفتاح غير صحيح"] });
    }
    if (!res.ok) return Resp.error().setStatus(503).setMessage("تعذر الاتصال الآن، حاول مرة أخرى");
  } catch {
    return Resp.error().setStatus(503).setMessage("تعذر الاتصال الآن، حاول مرة أخرى");
  } finally {
    clearTimeout(timer);
  }
  return Resp.success().setMessage("تم ربط الحساب");
};
