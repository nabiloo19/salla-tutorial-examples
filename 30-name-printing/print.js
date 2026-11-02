// Name printing: the fonts and colours (more with the add-on), cleaning the name the customer typed,
// and turning each order's cart note into a print job.
import db from "./db.js";
import { features } from "./billing.js";

// ---------- the styles: what comes with the plan, and what the add-on adds ----------

export const FONTS = [
  { key: "cairo", name: "Cairo", label: "كايرو", weight: 700, base: true },
  { key: "amiri", name: "Amiri", label: "أميري", weight: 700 },
  { key: "reem-kufi", name: "Reem Kufi", label: "ريم كوفي", weight: 700 },
  { key: "aref-ruqaa", name: "Aref Ruqaa", label: "رقعة", weight: 700 },
  { key: "lalezar", name: "Lalezar", label: "لاله زار", weight: 400 },
  { key: "marhey", name: "Marhey", label: "مرحي", weight: 600 },
  { key: "tajawal", name: "Tajawal", label: "تجوال", weight: 800 },
];
export const COLORS = [
  { key: "black", hex: "#111111", label: "أسود", base: true },
  { key: "white", hex: "#ffffff", label: "أبيض", base: true },
  { key: "gold", hex: "#c9a227", label: "ذهبي" },
  { key: "rose", hex: "#e05780", label: "وردي" },
  { key: "navy", hex: "#1f3a68", label: "كحلي" },
  { key: "green", hex: "#1e7a4c", label: "أخضر" },
  { key: "red", hex: "#c62828", label: "أحمر" },
  { key: "silver", hex: "#9aa0a6", label: "فضي" },
  { key: "brown", hex: "#6d4c41", label: "بني" },
  { key: "purple", hex: "#6a3fa0", label: "بنفسجي" },
];

// The one place that decides which styles a store may offer. The page, the store and the
// order all ask this, so the add-on is enforced on the server, not only hidden in a browser.
export function stylesFor(merchantId) {
  const more = features(merchantId).has("more_styles");
  return {
    fonts: FONTS.filter((f) => more || f.base),
    colors: COLORS.filter((c) => more || c.base),
  };
}

// ---------- the text a customer types ----------

// Letters (Arabic or Latin), digits, spaces and a few marks. No « », so the note can't be confused.
export function cleanText(raw, maxChars) {
  const text = String(raw ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
  if (!text || [...text].length > maxChars) return null;
  if (!/^[\p{L}\p{M}\p{N} .'&\-♥]+$/u.test(text)) return null;
  return text;
}

// What goes on the cart line. The merchant can read it on the order, and our server parses it back.
export function noteFor(text, font, color) {
  return `طباعة: «${text}» · ${font.label} · ${color.label} #PRINT:${font.key}:${color.key}`;
}

export function parseNote(notes) {
  const m = /«([^«»]+)».*#PRINT:([a-z-]+):([a-z]+)/s.exec(String(notes || ""));
  return m ? { text: m[1], font: m[2], color: m[3] } : null;
}

// ---------- the order arrives: one print job per printed line ----------

export function captureOrder(merchantId, order) {
  let jobs = 0;
  const allowed = stylesFor(merchantId);
  for (const line of order.items || []) {
    const wanted = parseNote(line.notes);
    if (!wanted) continue;
    const product = db.prepare("SELECT * FROM print_products WHERE merchant_id = ? AND product_id = ?").get(merchantId, Number(line.product?.id));
    if (!product) continue;
    const text = cleanText(wanted.text, product.max_chars);
    if (!text) continue;
    // A note is typed in a browser, so it can ask for anything. Check it against what this store has.
    const font = allowed.fonts.find((f) => f.key === wanted.font);
    const color = allowed.colors.find((c) => c.key === wanted.color);
    jobs += db.prepare(`INSERT OR IGNORE INTO print_jobs (merchant_id, order_id, order_number, product_id, quantity, text, font, color, adjusted, customer_name)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(merchantId, order.id, String(order.reference_id ?? order.id), product.product_id, Math.max(1, Number(line.quantity) || 1), text,
      (font ?? allowed.fonts[0]).key, (color ?? allowed.colors[0]).key, font && color ? 0 : 1,
      String(order.customer?.first_name || "").slice(0, 40)).changes;
  }
  return jobs;
}

export function cancelOrder(merchantId, orderId) {
  return db.prepare("UPDATE print_jobs SET status = 'cancelled' WHERE merchant_id = ? AND order_id = ? AND status = 'new'").run(merchantId, orderId).changes;
}
