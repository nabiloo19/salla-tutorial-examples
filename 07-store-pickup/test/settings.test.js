// Tests for settings.js: run them with `npm test`. Each one feeds a raw value the way Salla sends
// it and checks the clean config.
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeSettings, pickupStatus, settingsChecks, DEFAULTS } from "../settings.js";

// The shape a real app.settings.updated sends after the merchant saves every field
const saved = {
  pickup_enabled: true,
  pickup_note: { ar: "الاستلام من الباب الجانبي", en: null },
  support_email: "pickup@example.com",
  map_url: "https://maps.app.goo.gl/example",
  staff_pin: "4821",
  prep_minutes: 10,
  pickup_fee: 5.5,
  opens_at: "09:00:33",
  closes_at: "22:30:33",
  paused_until: "2026-10-31",
  pickup_days: ["tue", "thu", "sat", "fri"],
  slot_minutes: "15",
  badge_style: "full",
  badge_color: "#2A4246",
  badge_image: "https://cdn.salla.sa/form-builder/example.png",
};

test("a saved form becomes clean, typed values", () => {
  assert.deepEqual(normalizeSettings(saved), {
    pickup_enabled: true,
    pickup_note: { ar: "الاستلام من الباب الجانبي", en: "" },
    support_email: "pickup@example.com",
    map_url: "https://maps.app.goo.gl/example",
    staff_pin: "4821",
    prep_minutes: 10,
    pickup_fee: 5.5,
    opens_at: "09:00",
    closes_at: "22:30",
    paused_until: "2026-10-31",
    pickup_days: ["tue", "thu", "fri", "sat"],
    slot_minutes: 15,
    badge_style: "full",
    badge_color: "#2a4246",
    badge_image: "https://cdn.salla.sa/form-builder/example.png",
  });
});

test("a store that never saved the form gets every default", () => {
  assert.deepEqual(normalizeSettings({}), DEFAULTS);
  assert.deepEqual(normalizeSettings(null), DEFAULTS);
});

test("choices sent as { label, value } objects", () => {
  const c = normalizeSettings({
    slot_minutes: [{ label: "ساعة", value: "60" }],
    badge_style: { label: "كامل", value: "full" },
    pickup_days: [{ label: "الأحد", value: "sun" }, { label: "الإثنين", value: "mon" }],
  });
  assert.equal(c.slot_minutes, 60);
  assert.equal(c.badge_style, "full");
  assert.deepEqual(c.pickup_days, ["sun", "mon"]);
});

test("text where numbers or booleans are expected, and values out of range", () => {
  const c = normalizeSettings({ pickup_enabled: "false", prep_minutes: "999", pickup_fee: "2.5", slot_minutes: "45" });
  assert.equal(c.pickup_enabled, false);
  assert.equal(c.prep_minutes, 240);
  assert.equal(c.pickup_fee, 2.5);
  assert.equal(c.slot_minutes, 30); // not an option: the default
});

test("bad or empty values fall back safely", () => {
  const c = normalizeSettings({
    support_email: "not an email", map_url: "javascript:alert(1)", badge_color: "red",
    opens_at: "", paused_until: null, pickup_days: [], badge_image: null, pickup_note: null,
  });
  assert.equal(c.support_email, "");
  assert.equal(c.map_url, "");
  assert.equal(c.badge_color, DEFAULTS.badge_color);
  assert.equal(c.opens_at, "09:00");
  assert.equal(c.paused_until, "");
  assert.deepEqual(c.pickup_days, []); // settings that arrive with no days
  assert.deepEqual(c.pickup_note, { ar: "", en: "" });
});

// 2026-10-20 is a Tuesday. 11:00 UTC is 14:00 in Riyadh.
const tuesday2pm = new Date("2026-10-20T11:00:00Z");

test("open, closed, paused and off", () => {
  const c = normalizeSettings({ ...saved, paused_until: "" });
  assert.deepEqual(pickupStatus(c, tuesday2pm), { state: "open", until: "22:30" });
  assert.deepEqual(pickupStatus(c, new Date("2026-10-20T20:00:00Z")), // 23:00 Tuesday
    { state: "closed", next: { day: "thu", at: "09:00", inDays: 2 } });
  assert.deepEqual(pickupStatus(c, new Date("2026-10-20T03:00:00Z")), // 06:00 Tuesday
    { state: "closed", next: { day: "tue", at: "09:00", inDays: 0 } });
  assert.deepEqual(pickupStatus(normalizeSettings(saved), tuesday2pm), { state: "paused", until: "2026-10-31" });
  assert.deepEqual(pickupStatus({ ...c, pickup_enabled: false }, tuesday2pm), { state: "off" });
});

test("a pause date in the past does not pause pickup", () => {
  const c = normalizeSettings({ ...saved, paused_until: "1970-01-01" });
  assert.equal(pickupStatus(c, tuesday2pm).state, "open");
});

test("checks for things the merchant should fix", () => {
  assert.deepEqual(settingsChecks(normalizeSettings(saved)), []);
  assert.deepEqual(settingsChecks(normalizeSettings({ pickup_days: [], opens_at: "22:00", closes_at: "09:00" })),
    ["no_days", "hours", "no_email", "no_map"]);
  assert.deepEqual(pickupStatus(normalizeSettings({ pickup_days: [] }), tuesday2pm), { state: "closed", next: null });
});
