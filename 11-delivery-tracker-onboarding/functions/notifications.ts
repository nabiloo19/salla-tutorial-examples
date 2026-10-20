export default async (context: Onboarding): Promise<Resp> => {
  const SERVER_URL = "https://your-server.example.com"; // your server, no slash at the end

  const { fields } = context.payload.data;
  const email = String(fields.notify_email || "").trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return Resp.error().setStatus(422).setFields("راجع البريد", { notify_email: ["أدخل بريدًا إلكترونيًا صحيحًا"] });
  }

  // This step is optional: save what we can, and never stop the merchant here.
  const secret = context.settings?.function_secret;
  if (!secret) return Resp.success();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    await fetch(SERVER_URL + "/onboarding/notifications", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + secret },
      body: JSON.stringify({
        merchant: context.merchant.id,
        notify_email: email || null,
        daily_summary: fields.daily_summary === true || fields.daily_summary === "true",
      }),
      signal: controller.signal,
    });
  } catch {
  } finally {
    clearTimeout(timer);
  }
  return Resp.success();
};
