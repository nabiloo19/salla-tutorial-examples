// The three reports. Each returns the JSON shape its Report Builder report type expects:
// summary items, a calendar (day, hour, value) and bars with series and categories.
import db from "./db.js";

// 1. Summary: the last 30 days against the 30 days before.
export function summary(storeId) {
  const q = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS sales FROM orders
    WHERE merchant_id = ? AND created_at >= datetime('now', ?) AND created_at < datetime('now', ?)`);
  const now = q.get(storeId, "-30 days", "+1 minute"); // up to now, including an order saved this second
  const before = q.get(storeId, "-60 days", "-30 days");
  const pct = (a, b) => (b ? Math.round(((a - b) / b) * 1000) / 10 : 0);
  const aov = (x) => (x.n ? Math.round(x.sales / x.n) : 0);

  return {
    items: [
      { title: "المبيعات", current: Math.round(now.sales), previous: Math.round(before.sales),
        change: pct(now.sales, before.sales), unit: "sar", properties: { isBold: true } },
      { title: "الطلبات", current: now.n, previous: before.n, change: pct(now.n, before.n), unit: "orders" },
      { title: "متوسط قيمة الطلب", current: aov(now), previous: aov(before),
        change: pct(aov(now), aov(before)), unit: "sar" },
    ],
  };
}

// 2. Calendar: orders by day of the week and hour, in Saudi time, over the last 4 weeks.
export function calendar(storeId) {
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const rows = db.prepare(`SELECT CAST(strftime('%w', created_at, '+3 hours') AS INTEGER) AS d,
      CAST(strftime('%H', created_at, '+3 hours') AS INTEGER) AS h, COUNT(*) AS v
    FROM orders WHERE merchant_id = ? AND created_at >= datetime('now', '-28 days')
    GROUP BY d, h`).all(storeId);

  return {
    calendar: rows.map((r) => ({ day: days[r.d], hour: r.h, value: r.v })),
    labels: { no_value: "لا طلبات", low_value: "قليل", medium_value: "متوسط", high_value: "مرتفع" },
  };
}

// 3. Bar: how many orders fall into each price range, online payment against cash on delivery.
export function orderSizes(storeId) {
  const ranges = [[0, 100], [101, 250], [251, 500], [501, 100000]];
  const q = db.prepare(`SELECT SUM(is_cod = 0) AS online, SUM(is_cod = 1) AS cod FROM orders
    WHERE merchant_id = ? AND total BETWEEN ? AND ? AND created_at >= datetime('now', '-30 days')`);
  const bars = ranges.map(([start, end]) => {
    const r = q.get(storeId, start, end);
    const online = r.online || 0, cod = r.cod || 0, all = online + cod || 1;
    return { start, end, counts: [online, cod],
             ratios: [Math.round((online / all) * 100), Math.round((cod / all) * 100)] };
  });

  return {
    bars,
    series: [{ name: "دفع إلكتروني", color: "#74ABF5" }, { name: "الدفع عند الاستلام", color: "#F9979A" }],
    categories: ranges.map(([s, e]) => ({ start: s, end: e, label: e > 10000 ? `${s}+` : `${s} - ${e}` })),
  };
}
