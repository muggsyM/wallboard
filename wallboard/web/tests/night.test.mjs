import test from "node:test";
import assert from "node:assert/strict";
import { isNight, nightStartToday } from "../display/lib/night.js";

const TZ = "Europe/Prague";
// 2026-11-07 is CET (UTC+1): local HH:MM = UTC + 1 h.
const at = (hhmm) => new Date(`2026-11-07T${hhmm}:00+01:00`).getTime();
const N = { enabled: true, start: "23:00", end: "06:00" };

test("disabled is never night", () => {
  assert.equal(isNight(at("02:00"), { ...N, enabled: false }, TZ), false);
  assert.equal(isNight(at("02:00"), null, TZ), false);
});

test("wraps midnight: [23:00, 06:00)", () => {
  assert.equal(isNight(at("22:59"), N, TZ), false);
  assert.equal(isNight(at("23:00"), N, TZ), true);
  assert.equal(isNight(at("23:59"), N, TZ), true);
  assert.equal(isNight(at("00:00"), N, TZ), true);
  assert.equal(isNight(at("05:59"), N, TZ), true);
  assert.equal(isNight(at("06:00"), N, TZ), false);
  assert.equal(isNight(at("12:00"), N, TZ), false);
});

test("same-day window: [13:00, 15:30)", () => {
  const n = { enabled: true, start: "13:00", end: "15:30" };
  assert.equal(isNight(at("12:59"), n, TZ), false);
  assert.equal(isNight(at("13:00"), n, TZ), true);
  assert.equal(isNight(at("15:29"), n, TZ), true);
  assert.equal(isNight(at("15:30"), n, TZ), false);
});

test("uses the configured timezone, not the host's", () => {
  // 23:30 in Prague is 22:30 UTC and 17:30 in New York.
  const t = at("23:30");
  assert.equal(isNight(t, N, "Europe/Prague"), true);
  assert.equal(isNight(t, N, "UTC"), false);
  assert.equal(isNight(t, N, "America/New_York"), false);
});

test("accepts a Date", () => {
  assert.equal(isNight(new Date(at("01:00")), N, TZ), true);
});

test("empty or malformed window is never night", () => {
  assert.equal(isNight(at("01:00"), { enabled: true, start: "06:00", end: "06:00" }, TZ), false);
  assert.equal(isNight(at("01:00"), { enabled: true, start: "late", end: "06:00" }, TZ), false);
  assert.equal(isNight(at("01:00"), { enabled: true, start: "25:00", end: "06:00" }, TZ), false);
});

test("unknown timezone falls back to Europe/Prague", () => {
  assert.equal(isNight(at("23:30"), N, "Not/AZone"), true);
});

// 2026-11-20 is a Friday; nights ending on a Saturday or Sunday use the weekend window.
const on = (date, hhmm) => new Date(`2026-11-${date}T${hhmm}:00+01:00`).getTime();
const W = { enabled: true, start: "22:00", end: "06:00", weekend_start: "23:30", weekend_end: "08:00" };

test("weekend window covers Friday and Saturday nights", () => {
  // Thursday night: weekday times.
  assert.equal(isNight(on(19, "22:00"), W, TZ), true);
  assert.equal(isNight(on(20, "06:00"), W, TZ), false);
  // Friday night: weekend start and weekend end on Saturday morning.
  assert.equal(isNight(on(20, "22:00"), W, TZ), false);
  assert.equal(isNight(on(20, "23:30"), W, TZ), true);
  assert.equal(isNight(on(21, "07:59"), W, TZ), true);
  assert.equal(isNight(on(21, "08:00"), W, TZ), false);
  // Saturday night likewise.
  assert.equal(isNight(on(21, "23:00"), W, TZ), false);
  assert.equal(isNight(on(22, "07:00"), W, TZ), true);
  // Sunday night is a school night: weekday start, weekday end on Monday.
  assert.equal(isNight(on(22, "22:00"), W, TZ), true);
  assert.equal(isNight(on(23, "06:00"), W, TZ), false);
});

test("without both weekend times every night uses the weekday window", () => {
  const n = { ...W, weekend_start: null };
  assert.equal(isNight(on(20, "22:00"), n, TZ), true);
  assert.equal(isNight(on(21, "07:00"), n, TZ), false);
});

test("mixed windows: weekday wraps, weekend starts after midnight", () => {
  const n = { enabled: true, start: "22:00", end: "06:00", weekend_start: "00:30", weekend_end: "09:00" };
  assert.equal(isNight(on(20, "23:00"), n, TZ), false); // Friday evening: not yet
  assert.equal(isNight(on(21, "00:30"), n, TZ), true);
  assert.equal(isNight(on(21, "08:59"), n, TZ), true);
  assert.equal(isNight(on(22, "22:00"), n, TZ), true); // Sunday evening: weekday window
  assert.equal(isNight(on(23, "05:00"), n, TZ), true);
});

test("nightStartToday follows the night that starts this evening", () => {
  assert.equal(nightStartToday(on(19, "12:00"), W, TZ), 22 * 60);
  assert.equal(nightStartToday(on(20, "12:00"), W, TZ), 23 * 60 + 30);
  assert.equal(nightStartToday(on(22, "12:00"), W, TZ), 22 * 60);
  assert.equal(nightStartToday(on(22, "12:00"), { ...W, enabled: false }, TZ), null);
});
