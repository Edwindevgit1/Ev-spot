from datetime import UTC, datetime, timedelta

import pytest

from src.modules.agent.orchestration.references import RESULTS_MAX_AGE_MS, resolve_station_refs

NOW = datetime(2026, 12, 10, 6, tzinfo=UTC)


def state(**over):
    results = [{"position": 1, "stationId": "a" * 24, "name": "Marine Drive Hub"}, {"position": 2, "stationId": "b" * 24, "name": "Kaloor Budget"}]
    return {"lastResults": results, "lastResultsAt": NOW - timedelta(minutes=5), **over}


def test_resolves_positions_and_the_selected_station():
    r = resolve_station_refs([2, "selected"], state(selectedStation={"stationId": "c" * 24, "name": "Fort Kochi Fast"}), NOW)
    assert r == {"ok": True, "stations": [{"stationId": "b" * 24, "name": "Kaloor Budget"}, {"stationId": "c" * 24, "name": "Fort Kochi Fast"}]}


@pytest.mark.parametrize(
    ("refs", "over", "code"),
    [
        ([1], {"lastResults": [], "lastResultsAt": None}, "NO_RESULTS"),
        ([3], {}, "OUT_OF_RANGE"),
        ([1], {"lastResultsAt": NOW - timedelta(milliseconds=RESULTS_MAX_AGE_MS + 1)}, "STALE_RESULTS"),
        (["selected"], {}, "NO_SELECTION"),
    ],
)
def test_asks_the_driver(refs, over, code):
    r = resolve_station_refs(refs, state(**over), NOW)
    assert not r["ok"] and r["clarification"]["code"] == code


def test_asks_when_two_are_needed_but_both_are_the_same():
    r = resolve_station_refs([1, "selected"], state(selectedStation={"stationId": "a" * 24, "name": "Marine Drive Hub"}), NOW, 2)
    assert not r["ok"] and r["clarification"]["code"] == "SAME_STATION"


def test_says_how_many_stations_were_shown():
    r = resolve_station_refs([5], state(), NOW)
    assert r["clarification"]["message"] == "I only showed 2 stations. Which one do you mean (1–2)?"
