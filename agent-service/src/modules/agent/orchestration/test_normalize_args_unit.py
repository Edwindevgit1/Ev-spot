"""Clear formatting mistakes are fixed and recorded; meaning is never guessed."""

import pytest
from pydantic import ValidationError

from src.modules.agent.orchestration.catalog import model_tool_by_name
from src.modules.agent.orchestration.normalize_args import normalize_args

FIND, SLOTS, CHARGERS, COMPARE = "find_compatible_stations", "get_booking_slots", "get_charger_availability", "compare_stations"


def fix(tool, raw):
    return normalize_args(raw, model_tool_by_name(tool).normalization)


def valid(tool, args):
    try:
        model_tool_by_name(tool).schema.model_validate(args)
    except ValidationError:
        return False
    return True


def test_removes_zero_from_optional_filters_and_says_so():
    r = fix(FIND, {"minPowerKw": 0, "onlyLikelyAvailable": False, "sortBy": "nearest", "limit": 1, "maxDistanceKm": 0})
    assert r == {
        "ok": True,
        "args": {"onlyLikelyAvailable": False, "sortBy": "nearest", "limit": 1},
        "applied": ["maxDistanceKm: 0 removed (means no limit)", "minPowerKw: 0 removed (means no limit)"],
    }
    assert valid(FIND, r["args"])


def test_parses_a_list_sent_as_text():
    r = fix(CHARGERS, {"stations": "['1', '2']"})
    assert r["args"] == {"stations": [1, 2]} and valid(CHARGERS, r["args"])
    assert fix(COMPARE, {"stations": "[1, 3]"})["args"] == {"stations": [1, 3]}


def test_leaves_a_placeholder_for_validation_to_refuse():
    r = fix(SLOTS, {"chargerIndex": 1, "stationId": "[insert stationId here]", "date": "today"})
    assert r["ok"] and not valid(SLOTS, r["args"])


@pytest.mark.parametrize(
    ("tool", "raw", "expected"),
    [
        (FIND, {"maxDistanceKm": "10"}, {"maxDistanceKm": 10}),
        (FIND, {"onlyLikelyAvailable": "true"}, {"onlyLikelyAvailable": True}),
        (FIND, {"sortBy": "", "minPowerKw": None}, {}),
        (SLOTS, {"station": "2", "date": "today"}, {"station": 2, "date": "today"}),
        (SLOTS, {"station": "Selected", "date": "Tomorrow"}, {"station": "selected", "date": "tomorrow"}),
        (CHARGERS, {"stations": 2}, {"stations": [2]}),
        (CHARGERS, {"stations": "selected"}, {"stations": ["selected"]}),
        (FIND, '{"sortBy":"cheapest"}', {"sortBy": "cheapest"}),
    ],
)
def test_fixes(tool, raw, expected):
    r = fix(tool, raw)
    assert r["args"] == expected and r["applied"] and valid(tool, r["args"])


def test_does_nothing_to_right_arguments():
    args = {"sortBy": "cheapest", "maxDistanceKm": 10}
    assert fix(FIND, args) == {"ok": True, "args": args, "applied": []}


@pytest.mark.parametrize(
    ("tool", "raw"),
    [
        (SLOTS, {"station": "second", "date": "today"}),
        (SLOTS, {"station": "Marine Drive Hub", "date": "today"}),
        (CHARGERS, {"stations": ["64b0000000000000000000d1"]}),
        (SLOTS, {"station": 1, "date": "today", "charger": 0}),
        (SLOTS, {"station": 1, "date": "next friday"}),
        (FIND, {"maxDistanceKm": -5}),
        (FIND, {"userId": "64b000000000000000000001"}),
        (FIND, {"sortBy": "best"}),
    ],
)
def test_leaves_it_to_fail_validation(tool, raw):
    r = fix(tool, raw)
    assert r["ok"] and not valid(tool, r["args"])


def test_refuses_arguments_that_are_not_an_object():
    assert fix(FIND, "not json") == {"ok": False, "message": "The arguments are not valid JSON."}
    assert not fix(FIND, [1, 2])["ok"]
