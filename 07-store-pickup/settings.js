// Turns the raw values Salla sends into one clean, typed config.
// The rest of the app reads the result of normalizeSettings, never the raw values.

export const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

// What a store gets before the merchant saves the form. Same defaults as the form.
export const DEFAULTS = {
  pickup_enabled: true,
  pickup_note: { ar: "", en: "" },
  support_email: "",
  map_url: "",
  staff_pin: "",
  prep_minutes: 30,
  pickup_fee: 0,
  opens_at: "09:00",
  closes_at: "22:00",
  paused_until: "",
  pickup_days: ["sun", "mon", "tue", "wed", "thu"],
  slot_minutes: 30,
  badge_style: "compact",
  badge_color: "#004d5b",
  badge_image: "",
};

// One small converter per kind of value. Each returns a clean value or a fallback.
const toBool = (v, d) => {
  if (v === true || v === "true" || v === 1 || v === "1") return true;
  if (v === false || v === "false" || v === 0 || v === "0") return false;
  return d;
};

const toNumber = (v, d, min, max) => {
  if (v === undefined || v === null || v === "") return d;
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d;
};

const toText = (v) => (typeof v === "string" ? v.trim() : "");

// Multi-language fields arrive as { ar: "...", en: null }.
const toTranslated = (v) =>
  v && typeof v === "object" ? { ar: toText(v.ar), en: toText(v.en) } : { ar: toText(v), en: "" };

const toEmail = (v) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toText(v)) ? toText(v) : "");

const toLink = (v) => {
  try {
    const url = new URL(toText(v));
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
  } catch {
    return ""; // empty or not a link
  }
};

// Time pickers send "09:00:33". Keep "09:00".
const toTime = (v, d) => (/^([01]\d|2[0-3]):[0-5]\d/.test(toText(v)) ? toText(v).slice(0, 5) : d);

const toDate = (v) => (/^\d{4}-\d{2}-\d{2}/.test(toText(v)) ? toText(v).slice(0, 10) : "");

const toColor = (v, d) => (/^#([0-9a-f]{3}){1,2}$/i.test(toText(v)) ? toText(v).toLowerCase() : d);

// A choice can arrive as "15", as ["tue", "thu"], or as { label, value } objects.
const choices = (v) =>
  (Array.isArray(v) ? v : [v])
    .map((c) => (c && typeof c === "object" ? c.value : c))
    .filter((c) => c !== undefined && c !== null && c !== "")
    .map(String);

const oneOf = (v, allowed, d) => {
  const [first] = choices(v);
  return allowed.includes(first) ? first : d;
};

const someOf = (v, allowed, d) => {
  if (v === undefined || v === null) return d; // never saved: use the default
  const picked = choices(v);
  return allowed.filter((a) => picked.includes(a)); // in the form's order, no duplicates
};

export function normalizeSettings(raw) {
  const s = raw && typeof raw === "object" ? raw : {};
  const d = DEFAULTS;
  return {
    pickup_enabled: toBool(s.pickup_enabled, d.pickup_enabled),
    pickup_note: toTranslated(s.pickup_note),
    support_email: toEmail(s.support_email),
    map_url: toLink(s.map_url),
    staff_pin: toText(s.staff_pin),
    prep_minutes: Math.round(toNumber(s.prep_minutes, d.prep_minutes, 5, 240)),
    pickup_fee: Math.round(toNumber(s.pickup_fee, d.pickup_fee, 0, 100) * 100) / 100,
    opens_at: toTime(s.opens_at, d.opens_at),
    closes_at: toTime(s.closes_at, d.closes_at),
    paused_until: toDate(s.paused_until),
    pickup_days: someOf(s.pickup_days, DAYS, d.pickup_days),
    slot_minutes: Number(oneOf(s.slot_minutes, ["15", "30", "60"], String(d.slot_minutes))),
    badge_style: oneOf(s.badge_style, ["compact", "full"], d.badge_style),
    badge_color: toColor(s.badge_color, d.badge_color),
    badge_image: toLink(s.badge_image),
  };
}

// Is pickup open right now? Times are read in the store's time zone, not the server's.
export function pickupStatus(config, now = new Date(), timeZone = "Asia/Riyadh") {
  if (!config.pickup_enabled) return { state: "off" };

  const today = new Intl.DateTimeFormat("en-CA", { timeZone }).format(now); // "2026-10-18"
  if (config.paused_until > today) return { state: "paused", until: config.paused_until };

  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const part = (type) => parts.find((p) => p.type === type).value;
  const todayIndex = DAYS.indexOf(part("weekday").toLowerCase()); // "Sun" -> 0
  const time = `${part("hour")}:${part("minute")}`; // "14:05"

  const { pickup_days, opens_at, closes_at } = config;
  if (opens_at >= closes_at) return { state: "closed", next: null }; // hours make no sense

  if (pickup_days.includes(DAYS[todayIndex]) && time >= opens_at && time < closes_at) {
    return { state: "open", until: closes_at };
  }
  // Closed now: find the next opening in the coming week.
  for (let inDays = 0; inDays <= 7; inDays++) {
    const day = DAYS[(todayIndex + inDays) % 7];
    if (!pickup_days.includes(day)) continue;
    if (inDays === 0 && time >= opens_at) continue; // today's opening has passed
    return { state: "closed", next: { day, at: opens_at, inDays } };
  }
  return { state: "closed", next: null }; // no pickup days at all
}

// Things the merchant should fix. The page shows each one as a warning.
export function settingsChecks(config) {
  const checks = [];
  if (config.pickup_days.length === 0) checks.push("no_days");
  if (config.opens_at >= config.closes_at) checks.push("hours");
  if (!config.support_email) checks.push("no_email");
  if (!config.map_url) checks.push("no_map");
  return checks;
}
