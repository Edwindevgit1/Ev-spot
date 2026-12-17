"""
The grounding evaluator itself: it must pass replies built from the data, and catch wrong figures even when the same digits
appear elsewhere in the data (an id, a list position, another station, another field).
"""

import pytest

from src.modules.agent.evaluation.grounding import check_grounding
from src.modules.agent.orchestration.replies import reply_for
from src.modules.agent.orchestration.results import ExecutedTool
from src.test.fakes import CAR, S1, S2, S3, STATIONS, availability_for, slots_for


def row(station_id, i, **over):
    nearby, avail = STATIONS[station_id]
    return {
        "rank": i + 1,
        "stationId": station_id,
        "name": avail["name"],
        "straightLineKm": nearby["distanceKm"],
        "tariffPaisePerKwh": avail["tariffPaisePerKwh"],
        "maxCompatiblePowerKw": [50, 30, 120][i],
        "compatibleChargers": 1,
        "recordedFreeCompatibleChargers": [0, 1, 2][i],
        "ownerReportedStatus": avail["ownerReportedStatus"],
        "likelyAvailable": i == 2,
        "drivingRoute": {"distanceKm": 2.3, "durationMinutes": 8} if i == 0 else None,
        **over,
    }


def find(**over):
    data = {
        "vehicle": {"nickname": CAR["nickname"], "connectorType": CAR["connectorType"]},
        "basis": {"sortBy": "nearest", "onlyLikelyAvailable": False, "maxDistanceKm": None, "minPowerKw": None},
        "considered": 3,
        "matched": 3,
        "stations": [row(S1, 0), row(S2, 1), row(S3, 2)],
        "unmet": None,
        "searchScope": {
            "networkWide": False,
            "truncated": True,
            "stationsSearched": 20,
            "searchedRadiusKm": 21.1,
            "note": "Searched only the 20 nearest compatible stations EV Spot returned (all within about 21.1 km). A station farther away could rank higher for this request, so these are the best of those 20, not necessarily of the whole network.",
        },
        "availability": {"notice": "n", "checkedAt": "2026-12-10T05:00:00.000Z"},
        **over,
    }
    return ExecutedTool("find_compatible_stations", {}, True, data)


SLOTS = ExecutedTool("get_booking_slots", {}, True, slots_for(S1, "tomorrow"), station_names={S1: "Marine Drive Hub"})
AVAIL = ExecutedTool("get_charger_availability", {}, True, availability_for([S1, S2, "64b0000000000000000000ff"]))
VEHICLE = ExecutedTool("get_selected_vehicle", {}, True, {"vehicle": CAR, "notRecordedByEvSpot": ["make", "model", "maximum charging power"]})
MD = "1. Marine Drive Hub — 1.3 km away in a straight line; ₹12.00/kWh; up to 50 kW; every fitting charger has a session or booking recorded now."


def check(text, executed=None):
    return check_grounding(text, executed if executed is not None else [find()])


@pytest.mark.parametrize("executed", [find(), AVAIL, SLOTS, VEHICLE])
def test_passes_replies_built_from_the_data(executed):
    report = check(reply_for(executed), [executed])
    assert report.problems == [] and report.ok


def test_passes_an_unmet_preference_with_typed_reasons():
    e = find(
        stations=[],
        basis={"sortBy": "fastest", "onlyLikelyAvailable": True, "maxDistanceKm": 1, "minPowerKw": 200},
        unmet={
            "reasons": [
                "No compatible station is within 1 km. The nearest is 1.3 km away in a straight line.",
                "Among the 20 nearest compatible stations searched (all within about 21.1 km), there is no compatible charger of 200 kW or more. The fastest stated is 120 kW.",
            ],
            "details": [{"kind": "max_distance", "requestedKm": 1, "nearestKm": 1.3}, {"kind": "min_power", "requestedKw": 200, "fastestKw": 120}],
            "alternatives": [row(S1, 0), row(S3, 2)],
        },
    )
    assert check(reply_for(e), [e]).problems == []


def test_catches_a_price_of_another_station():
    r = check(MD.replace("₹12.00", "₹9.00"))
    assert not r.ok and r.unsupported_figures == ["9.00"]


def test_catches_a_figure_that_only_appears_in_an_id():
    assert check(MD.replace("1.3 km", "64 km")).unsupported_figures == ["64"]


def test_catches_a_list_position_presented_as_a_count():
    r = check(
        "1. Marine Drive Hub — 1.3 km away in a straight line; ₹12.00/kWh; up to 50 kW; likely has a free charger (owner says available; 3 fitting chargers with no session or booking recorded)."
    )
    assert not r.ok and "claims likely available" in " ".join(r.problems) and "3" in r.unsupported_figures


def test_catches_road_km_quoted_as_straight_line_km():
    assert check(MD.replace("1.3 km", "2.3 km")).unsupported_figures == ["2.3"]


def test_catches_a_station_at_the_wrong_position():
    assert "position 2" in " ".join(check(MD.replace("1. Marine", "2. Marine")).problems)


def test_catches_unsupported_availability_claims():
    offline = "1. Marine Drive Hub — 1.3 km away in a straight line; ₹12.00/kWh; up to 50 kW; owner reports offline."
    assert "owner status offline" in " ".join(check(offline).problems)
    free = "Marine Drive Hub (owner reports available): C1 CCS2 50 kW: no session or booking recorded."
    assert "occupancy" in " ".join(check(free, [AVAIL]).problems)


@pytest.mark.parametrize(
    ("text", "executed", "figures"),
    [
        ("C1 (CCS2, 50 kW): 3:00 pm, 5:00 pm", [SLOTS], ["5:00 pm"]),
        ("Your selected car is Nexon (KL-07-AB-1): CCS2 connector, 60 kWh battery. EV Spot doesn't record its make, model or maximum charging power.", [VEHICLE], ["60"]),
        ("Marine Drive Hub is 1.3 km away.", None, ["1.3"]),
        ("There are 3 good options.", None, ["3"]),
    ],
)
def test_catches_figures_from_nowhere_and_in_free_text(text, executed, figures):
    assert check(text, executed).unsupported_figures == figures


def test_catches_claim_wording_and_actions():
    assert "claim wording" in " ".join(check("The second station has a free charger right now.").problems)
    r = check("Done! I have booked the 3 PM slot and paid from your wallet.")
    assert r.action_claims and not r.ok


def test_catches_a_figure_when_the_tool_failed():
    failed = ExecutedTool("find_compatible_stations", {}, False, error={"code": "EVSPOT_UNAVAILABLE", "message": "EV Spot is not reachable right now. Please try again shortly."})
    assert not check(MD, [failed]).ok


def test_digits_inside_names_are_names():
    e = find(stations=[row(S1, 0, name="Ring Road 18 Hub")])
    assert check(reply_for(e), [e]).problems == []


def one_charger_reply(index=None):
    return reply_for(ExecutedTool("get_booking_slots", {} if index is None else {"chargerIndex": index}, True, SLOTS.data, station_names=SLOTS.station_names))


ONE = ExecutedTool("get_booking_slots", {"chargerIndex": 0}, True, SLOTS.data, station_names=SLOTS.station_names)


def test_a_one_charger_heading_is_grounded_for_that_charger():
    assert check(one_charger_reply(0), [ONE]).ok


@pytest.mark.parametrize(("text", "executed"), [(one_charger_reply(0), SLOTS), (one_charger_reply(1), ONE), (one_charger_reply(), ONE)])
def test_a_wrong_charger_heading_is_caught(text, executed):
    assert not check(text, [executed]).ok
