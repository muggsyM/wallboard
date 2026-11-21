import test from "node:test";
import assert from "node:assert/strict";
import { trackBuild, nightlyReloadMinute, crossedMinute } from "../display/lib/reload.js";

test("first snapshot only remembers the build", () => {
  assert.deepEqual(trackBuild(null, "abc"), { known: "abc", reload: false });
});

test("same build: no reload", () => {
  assert.deepEqual(trackBuild("abc", "abc"), { known: "abc", reload: false });
});

test("different build: reload, keep the old known build until the reload happens", () => {
  assert.deepEqual(trackBuild("abc", "def"), { known: "abc", reload: true });
});

test("a snapshot without a build never reloads", () => {
  assert.deepEqual(trackBuild("abc", undefined), { known: "abc", reload: false });
  assert.deepEqual(trackBuild(null, null), { known: null, reload: false });
});

test("nightly reload at night-mode start, else 03:30", () => {
  const TZ = "Europe/Prague";
  const thu = new Date("2026-11-19T12:00:00+01:00").getTime();
  const fri = new Date("2026-11-20T12:00:00+01:00").getTime();
  const n = { enabled: true, start: "23:00", end: "06:00" };
  assert.equal(nightlyReloadMinute(n, thu, TZ), 23 * 60);
  assert.equal(nightlyReloadMinute({ ...n, enabled: false }, thu, TZ), 3 * 60 + 30);
  assert.equal(nightlyReloadMinute({ ...n, start: "bad" }, thu, TZ), 3 * 60 + 30);
  assert.equal(nightlyReloadMinute(null, thu, TZ), 3 * 60 + 30);
  // Friday night uses the weekend start.
  const w = { ...n, weekend_start: "23:45", weekend_end: "08:00" };
  assert.equal(nightlyReloadMinute(w, thu, TZ), 23 * 60);
  assert.equal(nightlyReloadMinute(w, fri, TZ), 23 * 60 + 45);
});

test("crossedMinute: fires once when local time reaches the target", () => {
  assert.equal(crossedMinute(null, 210, 210), false); // first tick after load never fires
  assert.equal(crossedMinute(209, 209, 210), false);
  assert.equal(crossedMinute(209, 210, 210), true);
  assert.equal(crossedMinute(210, 210, 210), false); // already past: no repeat
  assert.equal(crossedMinute(200, 215, 210), true); // a stalled tick still fires
});

test("crossedMinute: wraps midnight", () => {
  assert.equal(crossedMinute(1439, 0, 0), true);
  assert.equal(crossedMinute(1439, 5, 3), true);
  assert.equal(crossedMinute(1439, 0, 23 * 60), false);
  assert.equal(crossedMinute(1380, 1379, 210), false); // clock stepped back a minute (NTP)
});
