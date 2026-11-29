import json

from wallboard.hub import Hub
from wallboard.tariff import KEEP_DAYS, TariffStore, day_slots

EGD = {
    "hdo_times_today_raw": [{"od": "00:45:00", "do": "05:45:00"}, {"od": "00:45:00", "do": "05:45:00"}],
    "date_today": "2026-11-29",
    "hdo_intervals": [
        {"od": "2026-11-28T22:15:00", "do": "2026-11-28T23:15:00"},
        {"od": "2026-11-29T14:15:00", "do": "2026-11-29T16:15:00"},
        {"od": "2026-11-29T00:45:00", "do": "2026-11-29T05:45:00"},
        {"od": "2026-11-29T00:45:00", "do": "2026-11-29T05:45:00"},
        {"od": "2026-11-30T22:00:00", "do": "2026-12-01T00:00:00"},
        {"od": "bad", "do": "2026-11-30T01:00:00"},
    ],
}


def test_day_slots_from_intervals_sorted_deduped_midnight_as_24():
    assert day_slots(EGD) == {
        "2026-11-28": [["22:15", "23:15"]],
        "2026-11-29": [["00:45", "05:45"], ["14:15", "16:15"]],
        "2026-11-30": [["22:00", "24:00"]],
    }


def test_day_slots_falls_back_to_raw_today_tomorrow():
    attrs = {
        "date_today": "2026-11-29",
        "hdo_times_today_raw": [{"od": "00:45:00", "do": "05:45:00"}, {"od": "00:45:00", "do": "05:45:00"}],
        "hdo_times_tomorrow_raw": [{"od": "21:45:00", "do": "00:00:00"}],
    }
    assert day_slots(attrs) == {"2026-11-29": [["00:45", "05:45"]], "2026-11-30": [["21:45", "24:00"]]}
    assert day_slots({"state": "x"}) == {}


async def test_store_remembers_days_publishes_and_persists(tmp_path):
    hub = Hub()
    store = TariffStore(tmp_path, hub)
    assert hub.snapshot()["tariff"] == {"days": {}}
    await store.observe(EGD)
    days = hub.snapshot()["tariff"]["days"]
    assert set(days) == {"2026-11-28", "2026-11-29", "2026-11-30"}
    # a later update without Saturday keeps Saturday
    await store.observe({"hdo_intervals": [{"od": "2026-12-02T01:00:00", "do": "2026-12-02T06:00:00"}]})
    assert "2026-11-28" in hub.snapshot()["tariff"]["days"]
    saved = json.loads((tmp_path / "tariff.json").read_text())
    assert saved["days"]["2026-12-02"] == [["01:00", "06:00"]]
    # reload from disk
    hub2 = Hub()
    TariffStore(tmp_path, hub2)
    assert hub2.snapshot()["tariff"]["days"] == saved["days"]


async def test_store_prunes_old_days_and_skips_unchanged(tmp_path):
    hub = Hub()
    sent = []

    async def spy(msg):
        sent.append(msg)

    hub._broadcast = spy
    store = TariffStore(tmp_path, hub)
    await store.observe({"hdo_intervals": [{"od": "2026-10-01T01:00:00", "do": "2026-10-01T02:00:00"}]})
    await store.observe({"hdo_intervals": [{"od": "2026-10-01T01:00:00", "do": "2026-10-01T02:00:00"}]})
    assert len(sent) == 1
    await store.observe({"hdo_intervals": [{"od": f"2026-10-{2 + KEEP_DAYS:02d}T01:00:00", "do": f"2026-10-{2 + KEEP_DAYS:02d}T02:00:00"}]})
    assert "2026-10-01" not in hub.snapshot()["tariff"]["days"]


def test_corrupt_file_starts_empty(tmp_path):
    (tmp_path / "tariff.json").write_text("{nope")
    hub = Hub()
    TariffStore(tmp_path, hub)
    assert hub.snapshot()["tariff"] == {"days": {}}
