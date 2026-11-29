import test from "node:test";
import assert from "node:assert/strict";
import { isWeekend, tariffView } from "../display/lib/tariff.js";

const days = {
  "2026-11-28": [["00:45", "05:45"], ["14:15", "16:15"], ["22:15", "23:15"]], // Sat
  "2026-11-29": [["00:45", "05:45"], ["14:15", "16:15"], ["22:15", "23:15"]], // Sun
  "2026-11-30": [["00:15", "05:30"], ["12:45", "14:15"], ["21:45", "23:00"]], // Mon
};

test("isWeekend: Saturday and Sunday only", () => {
  assert.equal(isWeekend("2026-11-28"), true);
  assert.equal(isWeekend("2026-11-29"), true);
  assert.equal(isWeekend("2026-11-30"), false);
  assert.equal(isWeekend("2026-12-04"), false);
});

test("on a Sunday: weekend row is today with the running slot lit, weekday row is tomorrow", () => {
  const v = tariffView(days, "2026-11-29", "14:20");
  assert.equal(v.weekend.date, "2026-11-29");
  assert.equal(v.weekend.today, true);
  assert.deepEqual(v.weekend.slots.map((s) => s.active), [false, true, false]);
  assert.equal(v.weekday.date, "2026-11-30");
  assert.equal(v.weekday.today, false);
  assert.ok(v.weekday.slots.every((s) => !s.active));
  assert.deepEqual(v.weekday.slots[0], { from: "00:15", to: "05:30", active: false });
});

test("midweek: the weekend row falls back to the latest weekend seen", () => {
  const v = tariffView({ ...days, "2026-12-02": [["01:00", "06:00"]] }, "2026-12-02", "16:15");
  assert.equal(v.weekday.date, "2026-12-02");
  assert.equal(v.weekend.date, "2026-11-29");
  assert.equal(v.weekend.today, false);
  assert.equal(v.weekday.slots[0].active, false);
});

test("slot end is exclusive; 24:00 covers the last minutes of the day", () => {
  const v = tariffView({ "2026-11-30": [["22:00", "24:00"]] }, "2026-11-30", "23:59");
  assert.equal(v.weekday.slots[0].active, true);
  assert.equal(tariffView(days, "2026-11-30", "05:30").weekday.slots[0].active, false);
});

test("nothing known: both rows null; junk keys ignored", () => {
  assert.deepEqual(tariffView({}, "2026-11-30", "10:00"), { weekday: null, weekend: null });
  assert.deepEqual(tariffView(undefined, "2026-11-30", "10:00"), { weekday: null, weekend: null });
  assert.equal(tariffView({ nope: [["1", "2"]] }, "2026-11-30", "10:00").weekday, null);
});
