// Night mode window check. Pure: no DOM. `now` is ms or a Date; `night` is the config
// {enabled, start, end, weekend_start?, weekend_end?} with "HH:MM" times; `tz` is an IANA zone.
//
// A window is [start, end) in local time of `tz` and wraps midnight when end < start. Each
// night uses the weekday window, except the nights that end on a Saturday or Sunday (Friday
// and Saturday nights; for a window that does not wrap, Saturday and Sunday), which use the
// weekend window when weekend_start and weekend_end are both set.

const FALLBACK_TZ = "Europe/Prague";
const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const formatters = new Map();

function formatter(tz) {
  let f = formatters.get(tz);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat("en-GB", {
        hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23", timeZone: tz,
      });
    } catch {
      f = formatter(FALLBACK_TZ);
    }
    formatters.set(tz, f);
  }
  return f;
}

export function parseHHMM(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s ?? ""));
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h < 24 && min < 60 ? h * 60 + min : null;
}

function localParts(now, tz) {
  const parts = formatter(tz || FALLBACK_TZ).formatToParts(new Date(now));
  const get = (type) => parts.find((p) => p.type === type).value;
  return { minute: Number(get("hour")) * 60 + Number(get("minute")), weekday: WEEKDAYS[get("weekday")] };
}

export function localMinutes(now, tz) {
  return localParts(now, tz).minute;
}

// {start, end, wraps} in minutes for the night ending on `weekday` (0 = Sunday), or null.
function windowEndingOn(night, weekday) {
  let start = parseHHMM(night.start);
  let end = parseHHMM(night.end);
  if (weekday === 0 || weekday === 6) {
    const ws = parseHHMM(night.weekend_start);
    const we = parseHHMM(night.weekend_end);
    if (ws !== null && we !== null) [start, end] = [ws, we];
  }
  if (start === null || end === null || start === end) return null;
  return { start, end, wraps: end < start };
}

function windows(now, night, tz) {
  const { minute, weekday } = localParts(now, tz);
  return {
    minute,
    today: windowEndingOn(night, weekday), // the night that ends today (or lies within today)
    tomorrow: windowEndingOn(night, (weekday + 1) % 7), // the night that may start this evening
  };
}

export function isNight(now, night, tz) {
  if (!night?.enabled) return false;
  const { minute: m, today, tomorrow } = windows(now, night, tz);
  if (today && (today.wraps ? m < today.end : m >= today.start && m < today.end)) return true;
  return !!(tomorrow?.wraps && m >= tomorrow.start);
}

// Local minute of day at which night mode starts today, or null (disabled / no window today).
export function nightStartToday(now, night, tz) {
  if (!night?.enabled) return null;
  const { today, tomorrow } = windows(now, night, tz);
  if (tomorrow?.wraps) return tomorrow.start;
  if (today && !today.wraps) return today.start;
  return null;
}
