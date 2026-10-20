// The AWB label as a real PDF: 100 x 150 mm, the size thermal label printers use.
import { createRequire } from "node:module";
import PDFDocument from "pdfkit";
import bwipjs from "bwip-js";

const require = createRequire(import.meta.url);
const FONT = require.resolve("@expo-google-fonts/ibm-plex-sans-arabic/400Regular/IBMPlexSansArabic_400Regular.ttf");
const BOLD = require.resolve("@expo-google-fonts/ibm-plex-sans-arabic/700Bold/IBMPlexSansArabic_700Bold.ttf");

const MM = 72 / 25.4; // PDF points per millimetre
const W = 100 * MM;
const H = 150 * MM;
const PAD = 4 * MM;

// PDFKit shapes Arabic letters but can mix up word order on a line.
// So we split the line into runs (one Arabic word, or a group of Latin words and numbers)
// and place each run ourselves, from right to left.
const ARABIC = /[\u0600-\u06FF]/;
function runs(text) {
  const out = [];
  for (const word of String(text ?? "").split(/\s+/).filter(Boolean)) {
    const last = out[out.length - 1];
    if (!ARABIC.test(word) && last && !ARABIC.test(last)) out[out.length - 1] = `${last} ${word}`;
    else out.push(word);
  }
  return out;
}

const lineWidth = (doc, parts) =>
  parts.reduce((w, p) => w + doc.widthOfString(p), 0) + doc.widthOfString(" ") * (parts.length - 1);

// One right-to-left line inside [x, x + width], aligned right or centered, shrunk until it fits (labels never wrap)
function line(doc, text, x, y, width, size, font = "ar", align = "right") {
  const parts = runs(text);
  doc.font(font).fontSize(size);
  while (size > 6 && lineWidth(doc, parts) > width) doc.fontSize(--size);
  const total = lineWidth(doc, parts);
  let right = align === "center" ? x + (width + total) / 2 : x + width;
  for (const p of parts) {
    const w = doc.widthOfString(p);
    doc.text(p, right - w, y, { lineBreak: false });
    right -= w + doc.widthOfString(" ");
  }
  return y + size * 1.45;
}

function box(doc, x, y, w, h) {
  doc.lineWidth(1).rect(x, y, w, h).stroke("#111");
}

function place(p) {
  return [
    p.name,
    p.phone,
    [p.city, p.address_line].filter(Boolean).join("، "),
    typeof p.short_address === "string" ? p.short_address : "",
  ].filter(Boolean);
}

export async function labelPdf(s, brand) {
  const from = JSON.parse(s.ship_from);
  const to = JSON.parse(s.ship_to);
  const isReturn = s.kind === "return";
  const barcode = await bwipjs.toBuffer({ bcid: "code128", text: s.awb, scale: 3, height: 14, includetext: false });

  const doc = new PDFDocument({ size: [W, H], margin: 0, info: { Title: `AWB ${s.awb}` } });
  doc.registerFont("ar", FONT).registerFont("bold", BOLD);
  const inner = W - PAD * 2;
  let y = PAD;

  // Header: brand on the right, delivery tag on the left
  line(doc, brand, PAD, y, inner, 16, "bold");
  const tag = isReturn ? "مرتجع" : s.window.split(" ")[0];
  doc.font("bold").fontSize(12);
  const tagW = doc.widthOfString(tag) + 4 * MM;
  box(doc, PAD, y, tagW, 7 * MM);
  line(doc, tag, PAD, y + 1 * MM, tagW, 12, "bold", "center");
  y += 8.5 * MM;
  line(doc, "توصيل في نفس اليوم داخل الرياض", PAD, y, inner - tagW - 2 * MM, 8);
  y += 5 * MM;
  doc.moveTo(PAD, y).lineTo(W - PAD, y).lineWidth(1.5).stroke("#111");
  y += 2.5 * MM;

  // Barcode + AWB number
  doc.image(barcode, PAD + 8 * MM, y, { width: inner - 16 * MM, height: 15 * MM });
  y += 16 * MM;
  doc.font("bold").fontSize(11).text(s.awb, PAD, y, { width: inner, align: "center", lineBreak: false });
  y += 6 * MM;

  // To (big) and From (small)
  const block = (title, lines, size) => {
    const h = 5 * MM + lines.length * size * 1.45 + 1.5 * MM;
    box(doc, PAD, y, inner, h);
    let ly = line(doc, title, PAD + 2 * MM, y + 1 * MM, inner - 4 * MM, 7, "bold");
    lines.forEach((l, i) => (ly = line(doc, l, PAD + 2 * MM, ly, inner - 4 * MM, i === 0 ? size + 1 : size, i === 0 ? "bold" : "ar")));
    y += h + 2 * MM;
  };
  block("إلى", place(to), 10);
  block("من", place(from), 8);

  // Cash on delivery and boxes, side by side
  const half = (inner - 2 * MM) / 2;
  const cell = (x, title, value) => {
    box(doc, x, y, half, 13 * MM);
    line(doc, title, x + 2 * MM, y + 1 * MM, half - 4 * MM, 7, "bold");
    line(doc, value, x, y + 5 * MM, half, 15, "bold", "center");
  };
  cell(PAD + half + 2 * MM, "الدفع عند الاستلام", s.cod_amount > 0 ? `${s.cod_amount} ر.س` : "مدفوع");
  cell(PAD, "الصناديق", String(s.boxes));
  y += 15 * MM;

  block("موعد التوصيل", [s.window], 9);
  if (s.description && y < H - 22 * MM) block("المحتوى", [s.description], 8);

  // Footer
  doc.font("ar").fontSize(7);
  line(doc, `طلب #${s.order_ref}`, PAD, H - PAD - 3 * MM, inner, 7);
  doc.text(s.awb, PAD, H - PAD - 3 * MM, { lineBreak: false });

  doc.end();
  return doc; // a readable stream: pipe it to the response
}
