// Low-tariff (HDO) schedule for the Home page's tariff card. No DOM.
//
// `days` is the server's hub topic tariff.days: {"2026-11-30": [["00:15", "05:30"], ...]},
// every day the HDO entity has shown in the last weeks (wallboard/tariff.py). The card shows
// one weekday row (Mon–Fri) and one weekend row (Sat–Sun), each from the sample nearest to
// today: today itself, else the next day known (tomorrow), else the latest one seen.

const isoDay = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
};

export function isWeekend(iso) {
  const d = isoDay(iso);
  return d === 0 || d === 6;
}

function nearest(dates, todayISO) {
  if (dates.includes(todayISO)) return todayISO;
  const future = dates.filter((d) => d > todayISO);
  if (future.length) return future[0];
  return dates.length ? dates[dates.length - 1] : null;
}

// -> {weekday: Row|null, weekend: Row|null}; Row = {date, today, slots: [{from, to, active}]}.
// `nowHHMM` ("14:20", local) marks the running slot in today's row.
export function tariffView(days, todayISO, nowHHMM) {
  const dates = Object.keys(days || {})
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && Array.isArray(days[d]))
    .sort();
  const row = (weekend) => {
    const date = nearest(dates.filter((d) => isWeekend(d) === weekend), todayISO);
    if (!date) return null;
    const today = date === todayISO;
    const slots = days[date]
      .filter((s) => Array.isArray(s) && s.length === 2)
      .map(([from, to]) => ({ from, to, active: today && from <= nowHHMM && nowHHMM < to }));
    return { date, today, slots };
  };
  return { weekday: row(false), weekend: row(true) };
}
