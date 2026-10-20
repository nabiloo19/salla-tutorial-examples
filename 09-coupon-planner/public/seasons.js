// Saudi occasions the merchant can plan a coupon for.
// Fixed Gregorian days get suggested dates. Hijri occasions (Ramadan and the two Eids)
// move every year, and the school calendar changes too, so the merchant picks those dates.
export const SEASONS = [
  { key: "national-day", ar: "اليوم الوطني", en: "Saudi National Day", code: "NATIONAL", month: 9, day: 23, days: 3 },
  { key: "founding-day", ar: "يوم التأسيس", en: "Saudi Founding Day", code: "FOUNDING", month: 2, day: 22, days: 3 },
  { key: "flag-day", ar: "يوم العلم", en: "Saudi Flag Day", code: "FLAG", month: 3, day: 11, days: 1 },
  { key: "ramadan", ar: "رمضان", en: "Ramadan", code: "RAMADAN", hijri: true },
  { key: "eid-al-fitr", ar: "عيد الفطر", en: "Eid al-Fitr", code: "EIDFITR", hijri: true },
  { key: "eid-al-adha", ar: "عيد الأضحى", en: "Eid al-Adha", code: "EIDADHA", hijri: true },
  { key: "white-friday", ar: "الجمعة البيضاء", en: "White Friday", code: "WHITEFRIDAY", whiteFriday: true, days: 4 },
  { key: "back-to-school", ar: "العودة للمدارس", en: "Back to School", code: "SCHOOL" },
];

export const seasonByKey = (key) => SEASONS.find((s) => s.key === key);

// Dates are plain "YYYY-MM-DD" strings in the store's time zone (Saudi Arabia).
export const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" });

const toUTC = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const fromUTC = (ms) => new Date(ms).toISOString().slice(0, 10);

export const addDays = (iso, n) => fromUTC(toUTC(iso) + n * 86400000);
export const daysBetween = (from, to) => Math.round((toUTC(to) - toUTC(from)) / 86400000);

// White Friday is the Friday after the fourth Thursday of November.
function whiteFriday(year) {
  const firstDay = new Date(Date.UTC(year, 10, 1)).getUTCDay();
  const firstThursday = 1 + ((4 - firstDay + 7) % 7);
  return fromUTC(Date.UTC(year, 10, firstThursday + 22));
}

// The next time a fixed-date occasion happens, or null when the merchant must pick the dates.
export function nextDates(season, from = today()) {
  if (season.hijri || (!season.month && !season.whiteFriday)) return null;
  for (const year of [+from.slice(0, 4), +from.slice(0, 4) + 1]) {
    const start = season.whiteFriday
      ? whiteFriday(year)
      : `${year}-${String(season.month).padStart(2, "0")}-${String(season.day).padStart(2, "0")}`;
    const end = addDays(start, season.days - 1);
    if (end > from) return { start, end }; // a coupon must end after today
  }
  return null;
}
