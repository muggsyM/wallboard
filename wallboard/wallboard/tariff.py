"""Low-tariff (HDO) schedule remembered per day, for the Home page's tariff card.

The HDO integration (e.g. EGD Distribuce, binary_sensor.<...>_hdo_status) only carries
yesterday, today and tomorrow (`hdo_intervals`, local naive ISO datetimes; older versions
only `hdo_times_today_raw` / `hdo_times_tomorrow_raw` with `date_today`). On a Wednesday
that holds no weekend day, so every day seen is kept in <data>/tariff.json for KEEP_DAYS
and the display picks the nearest weekday and weekend sample (web/display/lib/tariff.js).

Hub topic "tariff": {"days": {"2026-11-30": [["00:15", "05:30"], ...], ...}}.
"""

from __future__ import annotations

import json
import logging
import re
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

from .config import _atomic_write
from .hub import Hub

log = logging.getLogger(__name__)

KEEP_DAYS = 21
FILE_NAME = "tariff.json"
_ISO = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _hhmm(dt: datetime) -> str:
    return dt.strftime("%H:%M")


def _parse(value: Any) -> datetime | None:
    try:
        dt = datetime.fromisoformat(str(value))
    except ValueError:
        return None
    return dt.replace(tzinfo=None)  # wall-clock local time, as the integration means it


def _slot(start: datetime, end: datetime) -> list[str] | None:
    if end <= start:
        return None
    # An interval ending at (or after) the next midnight is shown up to 24:00.
    stop = "24:00" if end.date() > start.date() else _hhmm(end)
    return [_hhmm(start), stop]


def day_slots(attrs: dict[str, Any]) -> dict[str, list[list[str]]]:
    """{iso date: sorted unique [[start, end], ...]} from an HDO entity's attributes."""
    days: dict[str, set[tuple[str, str]]] = {}

    def add(start: datetime | None, end: datetime | None) -> None:
        if start is None or end is None:
            return
        s = _slot(start, end)
        if s:
            days.setdefault(start.date().isoformat(), set()).add((s[0], s[1]))

    intervals = attrs.get("hdo_intervals")
    if isinstance(intervals, list) and intervals:
        for item in intervals:
            if isinstance(item, dict):
                add(_parse(item.get("od")), _parse(item.get("do")))
    else:
        try:
            today = date.fromisoformat(str(attrs.get("date_today")))
        except ValueError:
            today = None
        if today is not None:
            for key, day in (("hdo_times_today_raw", today), ("hdo_times_tomorrow_raw", today + timedelta(days=1))):
                for item in attrs.get(key) or []:
                    if not isinstance(item, dict):
                        continue
                    try:
                        start = datetime.combine(day, datetime.strptime(str(item.get("od"))[:5], "%H:%M").time())
                        end_t = datetime.strptime(str(item.get("do"))[:5], "%H:%M").time()
                    except ValueError:
                        continue
                    end = datetime.combine(day, end_t)
                    if end <= start:  # "...-00:00" = midnight of the next day
                        end += timedelta(days=1)
                    add(start, end)
    return {d: [list(x) for x in sorted(v)] for d, v in sorted(days.items())}


class TariffStore:
    def __init__(self, data_dir: Path, hub: Hub) -> None:
        self._path = Path(data_dir) / FILE_NAME
        self._hub = hub
        self._days: dict[str, list[list[str]]] = {}
        try:
            data = json.loads(self._path.read_text(encoding="utf-8"))
            days = data.get("days") if isinstance(data, dict) else None
            if isinstance(days, dict):
                self._days = {
                    k: v for k, v in days.items() if isinstance(k, str) and _ISO.match(k) and isinstance(v, list)
                }
        except FileNotFoundError:
            pass
        except (OSError, ValueError) as exc:
            log.warning("%s could not be read (%s); starting empty", self._path.name, type(exc).__name__)
        hub.set_topic("tariff", self.payload())

    def payload(self) -> dict[str, Any]:
        return {"days": dict(self._days)}

    async def observe(self, attrs: dict[str, Any]) -> None:
        """Merge the days in an HDO entity's attributes; publish and save when anything changed."""
        seen = day_slots(attrs)
        if not seen:
            return
        days = {**self._days, **seen}
        newest = date.fromisoformat(max(days))
        cutoff = (newest - timedelta(days=KEEP_DAYS)).isoformat()
        days = {k: v for k, v in sorted(days.items()) if k >= cutoff}
        if days == self._days:
            return
        self._days = days
        try:
            _atomic_write(self._path, json.dumps({"days": days}, indent=1), 0o644)
        except OSError as exc:
            log.warning("%s could not be written (%s)", self._path.name, type(exc).__name__)
        await self._hub.publish({"type": "tariff", "tariff": self.payload()})
