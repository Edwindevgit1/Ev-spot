from datetime import UTC, datetime, timedelta

from src.modules.agent.orchestration.station_names import named_stations, refer_by_number

NOW = datetime(2026, 12, 10, 5, 0, tzinfo=UTC)
STATIONS = [{"id": "a", "name": "Station 3"}, {"id": "b", "name": "Green Hub"}, {"id": "c", "name": "Green Hub Kochi"}, {"id": "d", "name": "Charging Station"}]


def read(text, state):
    return refer_by_number(text, named_stations(text, STATIONS), state, NOW)


def test_a_name_becomes_its_number_in_the_list():
    state = {"lastResults": []}
    assert read("book a slot in the station 3", state) == "book a slot in the station 1"
    assert state["lastResults"] == [{"position": 1, "stationId": "a", "name": "Station 3"}]
    assert state["lastResultsAt"] == NOW


def test_a_current_list_keeps_its_numbers_and_an_old_one_is_replaced():
    shown = [{"position": 1, "stationId": "x", "name": "Other"}]
    state = {"lastResults": list(shown), "lastResultsAt": NOW - timedelta(minutes=5)}
    assert read("slots at green-hub kochi tomorrow", state) == "slots at station 2 tomorrow"
    assert [r["stationId"] for r in state["lastResults"]] == ["x", "c"]
    state = {"lastResults": list(shown), "lastResultsAt": NOW - timedelta(hours=2)}
    assert read("slots at Green Hub", state) == "slots at station 1"
    assert [r["stationId"] for r in state["lastResults"]] == ["b"]


def test_generic_and_partial_words_name_nothing():
    for text in ("find a charging station", "the green one", "station 30", "book the second one"):
        assert named_stations(text, STATIONS) == []
