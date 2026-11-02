export default async (context: Onboarding): Promise<Resp> => {
  // The "wholesale" onboarding step's App Function. Salla runs it when the merchant presses Next on
  // that step after installing. It checks every field at once, makes sure the wholesale customer
  // group really exists in the store, then saves the rule on your server. Errors show under each field.
  const BACKEND_URL = "https://your-server.example.com"; // your server, no slash at the end

  const fields = context.payload.data.fields;
  const errors: { [field: string]: string[] } = {};

  // Arabic and Persian digits become Latin ones, so "١٠٠٠" and "1000" mean the same.
  const toLatin = (text: string) =>
    text.replace(/[٠-٩۰-۹]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹".indexOf(digit) % 10));
  // Names match however they were typed: extra spaces, case, and ة/ه, أ/إ/آ/ا, ى/ي
  const tidy = (text: string) =>
    toLatin(text).trim().replace(/\s+/g, " ").toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");

  // ---------- 1. Instant checks: no network, every field in one pass ----------

  const groupText = tidy(String(fields.wholesale_group || ""));
  if (!groupText) {
    errors.wholesale_group = ["اكتب اسم مجموعة عملاء الجملة"];
  }

  // A choice field arrives as a list: [{ label: "عدد قطع", value: "quantity" }]
  const choice = Array.isArray(fields.minimum_type) ? (fields.minimum_type[0] || {}).value : fields.minimum_type;
  if (choice !== "amount" && choice !== "quantity") {
    errors.minimum_type = ["اختر نوع الحد الأدنى: مبلغ أو عدد قطع"];
  }

  // "١٬٠٠٠" or "1,000" or "١٠٠٠٫٥" all become "1000" or "1000.5"
  const minimumText = toLatin(String(fields.minimum_value || "")).replace(/[\s,٬]/g, "").replace("٫", ".");
  const minimum = Number(minimumText);
  const maximum = choice === "quantity" ? 100000 : 1000000;
  if (!/^\d+(\.\d{1,2})?$/.test(minimumText)) {
    errors.minimum_value = ["اكتب رقمًا موجبًا، مثل 1000 أو ١٠٠٠"];
  } else if (choice === "quantity" && minimum % 1 !== 0) {
    errors.minimum_value = ["عدد القطع رقم صحيح بلا كسور"];
  } else if (minimum < 1 || minimum > maximum) {
    errors.minimum_value = ["اكتب رقمًا من 1 إلى " + maximum];
  }

  // ---------- 2. One check against real store data: does the group exist? ----------

  let group: { id: number; name: string } | null = null;
  let lookupFailed = false;
  if (!errors.wholesale_group) {
    const names: string[] = [];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000); // one deadline for every page
    try {
      for (let page = 1; page <= 5 && !group; page++) {
        // No Authorization header: Salla signs the call for this store (needs customers.read)
        const res = await fetch("https://api.salla.dev/admin/v2/customers/groups?page=" + page, {
          headers: { Accept: "application/json" },
          signal: controller.signal,
        });
        if (!res.ok) {
          lookupFailed = true;
          break;
        }
        const body = await res.json();
        const list = Array.isArray(body.data) ? body.data : [];
        for (const g of list) {
          names.push(String(g.name));
          if (String(g.id) === groupText || tidy(String(g.name)) === groupText) {
            group = { id: Number(g.id), name: String(g.name) };
          }
        }
        const p = body.pagination || {};
        const morePages = p.next ? true : Number(p.currentPage || p.current || page) < Number(p.totalPages || 0);
        if (!morePages) break;
      }
    } catch {
      lookupFailed = true; // timed out or Salla unreachable
    } finally {
      clearTimeout(timer);
    }

    if (lookupFailed) {
      errors.wholesale_group = ["تعذر التحقق من المجموعة الآن، احفظ الخطوة مرة أخرى بعد قليل"];
    } else if (!group && names.length === 0) {
      errors.wholesale_group = ["لا توجد مجموعات عملاء في متجرك بعد. أنشئ مجموعة لعملاء الجملة ثم عد إلى هذه الخطوة"];
    } else if (!group) {
      errors.wholesale_group = ["لا توجد مجموعة بهذا الاسم. مجموعات متجرك: " + names.slice(0, 5).join("، ")];
    }
  }

  // All problems together, each one under its own field
  if (Object.keys(errors).length > 0 || !group) {
    return Resp.error().setStatus(lookupFailed ? 503 : 422).setFields("راجع الحقول المظللة", errors);
  }

  // ---------- 3. Save the clean values on your server (bounded too) ----------

  const secret = context.settings?.function_secret; // written by your server when the store installs
  if (!secret) {
    return Resp.error().setStatus(503).setMessage("نجهز التطبيق لمتجرك، احفظ الخطوة مرة أخرى بعد لحظات");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    const res = await fetch(BACKEND_URL + "/onboarding/wholesale", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + secret },
      body: JSON.stringify({
        merchant_id: context.merchant.id,
        group_id: group.id,
        group_name: group.name,
        minimum_type: choice,
        minimum_value: minimum,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      return Resp.error().setStatus(503).setMessage("لم نتمكن من حفظ الإعداد الآن، حاول مرة أخرى");
    }
  } catch {
    return Resp.error().setStatus(503).setMessage("لم نتمكن من حفظ الإعداد الآن، حاول مرة أخرى");
  } finally {
    clearTimeout(timer);
  }

  return Resp.success().setMessage("تم الحفظ. سيرى عملاء مجموعة \"" + group.name + "\" زر طلب الجملة في متجرك");
};
