// HTML for the customer tracking page and the courier ops board. Arabic first, RTL.

const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export const STATUS = {
  in_progress: { ar: "البوليصة جاهزة، بانتظار المندوب", tone: "info" },
  driver_assigned: { ar: "تم تعيين مندوب", tone: "info" },
  in_transit: { ar: "استلم المندوب الشحنة", tone: "info" },
  delivering: { ar: "المندوب في الطريق إليك", tone: "warn" },
  delivered: { ar: "تم التسليم", tone: "ok" },
  to_be_reattempted: { ar: "تعذر التسليم، سنعيد المحاولة", tone: "bad" },
  cancelled: { ar: "ملغاة", tone: "bad" },
};

const BASE_CSS = `
  :root { --primary:#004d5b; --accent:#73fcd7; --ok:#00b259; --bad:#f5434a; --warn:#d97706; --info:#2563eb;
    --bg:#f8f8f8; --surface:#fff; --border:#e5e7eb; --text:#1f2937; --muted:#6b7280; --soft:#f1f5f4; }
  @media (prefers-color-scheme: dark) { :root { --primary:#baefe3; --bg:#1d1e20; --surface:#26282b;
    --border:#3a3d42; --text:#f3f4f6; --muted:#9ca3af; --soft:#2f3236; } }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--text);
    font:15px/1.6 "IBM Plex Sans Arabic", system-ui, sans-serif; }
  .chip { display:inline-block; font-size:12px; font-weight:700; padding:3px 10px; border-radius:999px; white-space:nowrap; }
  .chip.info { background:color-mix(in srgb,var(--info) 14%,transparent); color:var(--info); }
  .chip.warn { background:color-mix(in srgb,var(--warn) 14%,transparent); color:var(--warn); }
  .chip.ok { background:color-mix(in srgb,var(--ok) 14%,transparent); color:var(--ok); }
  .chip.bad { background:color-mix(in srgb,var(--bad) 14%,transparent); color:var(--bad); }
`;

function shell(title, css, body) {
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;600;700&display=swap" rel="stylesheet">
<style>${BASE_CSS}${css}</style></head><body>${body}</body></html>`;
}

const chip = (status) => {
  const s = STATUS[status] || { ar: status, tone: "info" };
  return `<span class="chip ${s.tone}">${esc(s.ar)}</span>`;
};

// Public page the customer opens from the tracking link on their order
export function trackingPage(s, events, brand) {
  const to = JSON.parse(s.ship_to);
  const css = `
    .wrap { max-width:520px; margin:0 auto; padding:24px 16px; display:grid; gap:16px; }
    .card { background:var(--surface); border:1px solid var(--border); border-radius:12px; padding:20px; }
    h1 { margin:0; font-size:20px; color:var(--primary); } .muted { color:var(--muted); font-size:13px; }
    .pin { text-align:center; } .pin strong { display:block; font-size:40px; letter-spacing:10px; color:var(--primary); direction:ltr; }
    ol { list-style:none; margin:0; padding:0; display:grid; gap:14px; }
    li { display:flex; gap:12px; align-items:flex-start; }
    li i { width:10px; height:10px; margin-top:7px; border-radius:50%; background:var(--border); flex:none; }
    li:first-child i { background:var(--ok); box-shadow:0 0 0 4px color-mix(in srgb,var(--ok) 20%,transparent); }
    .driver { display:flex; justify-content:space-between; align-items:center; gap:12px; }
    .call { background:var(--primary); color:#fff; text-decoration:none; padding:8px 16px; border-radius:8px; font-weight:600; }
    @media (prefers-color-scheme: dark) { .call { color:#1d1e20; } }`;
  const done = ["delivered", "cancelled"].includes(s.status);
  const body = `
  <main class="wrap">
    <div class="card">
      <div class="muted">${esc(brand)} · شحنة <span dir="ltr">${esc(s.awb)}</span></div>
      <h1>${esc(STATUS[s.status]?.ar || s.status)}</h1>
      <div class="muted">${esc(to.name)} · ${esc(to.city)} · ${esc(s.window)}</div>
    </div>
    ${s.pin && !done ? `<div class="card pin"><div class="muted">رمز التسليم، أعطه للمندوب عند وصول الشحنة فقط</div><strong>${esc(s.pin)}</strong></div>` : ""}
    ${s.driver_name && !done ? `<div class="card driver"><div><div class="muted">المندوب</div><b>${esc(s.driver_name)}</b></div>
      <a class="call" href="tel:${esc(s.driver_mobile)}">اتصال</a></div>` : ""}
    <div class="card"><ol>${events
      .map((e) => `<li><i></i><div><b>${esc(STATUS[e.status]?.ar || e.status)}</b><div class="muted">${esc(e.note || "")} · ${esc(e.at)}</div></div></li>`)
      .join("")}</ol></div>
  </main>`;
  return shell(`تتبع ${s.awb}`, css, body);
}

// The courier's own dispatch board: one card per open shipment, one button per next step
export function opsPage(rows, flash) {
  const css = `
    .wrap { max-width:980px; margin:0 auto; padding:24px 16px; display:grid; gap:16px; }
    header { display:flex; justify-content:space-between; align-items:center; }
    h1 { margin:0; font-size:22px; color:var(--primary); }
    .flash { background:var(--surface); border:1px solid var(--border); border-inline-start:4px solid var(--primary); padding:12px 16px; border-radius:8px; }
    .flash.bad { border-inline-start-color:var(--bad); }
    .grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(300px,1fr)); gap:12px; }
    .card { background:var(--surface); border:1px solid var(--border); border-radius:12px; padding:16px; display:grid; gap:10px; }
    .head { display:flex; justify-content:space-between; align-items:center; gap:8px; }
    .awb { font-weight:700; direction:ltr; } .muted { color:var(--muted); font-size:13px; }
    form { display:flex; gap:6px; flex-wrap:wrap; margin:0; }
    input { flex:1; min-width:0; padding:8px 10px; border:1px solid var(--border); border-radius:8px; background:var(--bg); color:var(--text); font:inherit; }
    button { padding:8px 14px; border-radius:8px; border:0; background:var(--primary); color:#fff; font:inherit; font-weight:600; cursor:pointer; }
    button.ghost { background:transparent; color:var(--bad); border:1px solid color-mix(in srgb,var(--bad) 40%,transparent); }
    @media (prefers-color-scheme: dark) { button { color:#1d1e20; } }
    a { color:var(--primary); }
    .empty { text-align:center; padding:48px 16px; color:var(--muted); }`;

  const step = (s) => {
    const id = esc(s.salla_id);
    const btn = (action, text, extra = "") =>
      `<form method="post" action="/ops/shipments/${id}/${action}">${extra}<button>${text}</button></form>`;
    if (s.status === "in_progress")
      return btn("assign", "تعيين", `<input name="name" placeholder="اسم المندوب" required><input name="mobile" placeholder="9665xxxxxxxx" required dir="ltr">`);
    if (s.status === "driver_assigned") return btn("pickup", "استلمها المندوب من التاجر");
    if (s.status === "in_transit") return btn("out", "خرج للتوصيل");
    if (s.status === "to_be_reattempted") return btn("out", "إعادة محاولة التوصيل");
    if (s.status === "delivering")
      return (
        btn("deliver", "تم التسليم", s.pin ? `<input name="pin" placeholder="رمز التسليم من العميل" inputmode="numeric" required>` : "") +
        `<form method="post" action="/ops/shipments/${id}/fail"><button class="ghost">تعذر التسليم</button></form>`
      );
    return "";
  };

  const cards = rows
    .map((s) => {
      const to = JSON.parse(s.ship_to);
      return `<div class="card">
        <div class="head"><span class="awb">${esc(s.awb)}</span>${chip(s.status)}</div>
        <div><b>${esc(to.name)}</b> · ${esc(to.city)}<div class="muted">${esc(to.address_line || "")}</div></div>
        <div class="muted">${s.kind === "return" ? "مرتجع · " : ""}${esc(s.window)} · ${s.cod_amount > 0 ? `تحصيل ${esc(s.cod_amount)} ر.س` : "مدفوع"} · ${esc(s.boxes)} صندوق</div>
        ${s.driver_name ? `<div class="muted">المندوب: ${esc(s.driver_name)}</div>` : ""}
        ${step(s)}
        <div class="muted"><a href="/labels/${esc(s.label_token)}.pdf" target="_blank">البوليصة</a> · <a href="/t/${esc(s.track_token)}" target="_blank">صفحة التتبع</a></div>
      </div>`;
    })
    .join("");

  const body = `
  <main class="wrap">
    <header><h1>لوحة التوزيع</h1><span class="muted">${rows.length} شحنة مفتوحة</span></header>
    ${flash ? `<div class="flash ${flash.ok ? "" : "bad"}">${esc(flash.text)}</div>` : ""}
    ${rows.length ? `<div class="grid">${cards}</div>` : `<div class="empty">لا توجد شحنات مفتوحة الآن</div>`}
  </main>`;
  return shell("لوحة التوزيع", css, body);
}
