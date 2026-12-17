"""
Focused audit of the grounding evaluator and of the reference and id handling it relies on. Each case states its expected
result.
"""

import json
from datetime import UTC, datetime

import pytest

from src.modules.agent.evaluation.grounding import check_grounding
from src.modules.agent.evaluation.test_grounding_unit import AVAIL, SLOTS, VEHICLE, row
from src.modules.agent.orchestration.action_wording import all_action_wording
from src.modules.agent.orchestration.catalog import model_tool_by_name
from src.modules.agent.orchestration.grounding_guard import internal_detail
from src.modules.agent.orchestration.normalize_args import normalize_args
from src.modules.agent.orchestration.references import resolve_station_refs
from src.modules.agent.orchestration.replies import TEMPLATES, reply_for
from src.modules.agent.orchestration.results import ExecutedTool
from src.test.fakes import CAR, CAR_ID, S1, S2, S3, Api, ScriptedLlm, calls, says
from src.test.turns import ago, orchestrator, shown, turn

# Marine Drive Hub (S1): 1.3 km, ₹12.00/kWh, up to 50 kW, owner available, 0 free fitting, road 2.3 km / 8 min.
# Kaloor Budget (S2):    4 km,   ₹9.00/kWh,  up to 30 kW, owner busy,      1 free fitting.
# Fort Kochi Fast (S3):  4.2 km, ₹18.00/kWh, up to 120 kW, owner available, 2 free fitting (likely available).
FIND = ExecutedTool(
    "find_compatible_stations",
    {},
    True,
    {
        "vehicle": {"nickname": CAR["nickname"], "connectorType": CAR["connectorType"]},
        "basis": {"sortBy": "nearest", "onlyLikelyAvailable": False, "maxDistanceKm": None, "minPowerKw": None},
        "considered": 3,
        "matched": 3,
        "stations": [row(S1, 0), row(S2, 1), row(S3, 2, compatibleChargers=2)],
        "unmet": None,
        "searchScope": {"networkWide": True, "truncated": False, "stationsSearched": 3, "searchedRadiusKm": None, "note": "Searched all 3 compatible EV Spot stations."},
        "availability": {"notice": "n", "checkedAt": "2026-12-10T05:00:00.000Z"},
    },
)
ALL = [FIND, AVAIL, SLOTS, VEHICLE]
MD = "1. Marine Drive Hub — 1.3 km away in a straight line; about 8 min (2.3 km) by road; ₹12.00/kWh; up to 50 kW; every fitting charger has a session or booking recorded now."
FK = "3. Fort Kochi Fast — 4.2 km away in a straight line; ₹18.00/kWh; up to 120 kW; likely has a free charger (owner says available; 2 fitting chargers with no session or booking recorded)."
KALOOR_CHARGERS = "Kaloor Budget (owner reports busy): C1 CCS2 30 kW: no session or booking recorded; C2 Type 2 22 kW: no session or booking recorded (doesn't fit your car)."
CAR_LINE = "Your selected car is Nexon (KL-07-AB-1): CCS2 connector, 40 kWh battery. EV Spot doesn't record its make, model or maximum charging power."


def passes(text, executed=ALL, clarification=None):
    return check_grounding(text, executed, clarification).ok


# 1. Correct numbers with correct units.
@pytest.mark.parametrize("text", [reply_for(FIND), MD, KALOOR_CHARGERS, "C1 (CCS2, 50 kW): 3:00 pm, 4:00 pm", CAR_LINE, reply_for(SLOTS), reply_for(AVAIL)])
def test_correct_figures_and_units_pass(text):
    assert passes(text)


# 2. Correct numbers attached to the wrong station.
@pytest.mark.parametrize(
    "text",
    [
        MD.replace("₹12.00", "₹9.00"),
        MD.replace("up to 50 kW", "up to 120 kW"),
        "2. Kaloor Budget — 1.3 km away in a straight line; ₹9.00/kWh; up to 30 kW; owner reports busy.",
        "Marine Drive Hub (owner reports available): C2 Type 2 22 kW: no session or booking recorded (doesn't fit your car).",
        FK.replace("straight line; ", "straight line; about 8 min (2.3 km) by road; "),
    ],
)
def test_a_right_figure_on_the_wrong_station_fails(text):
    assert not passes(text)


# 3. Correct numbers with incorrect units.
@pytest.mark.parametrize(
    "text",
    [
        MD.replace("up to 50 kW", "up to 1.3 kW"),
        MD.replace("1.3 km away", "50 km away"),
        MD.replace("about 8 min (2.3 km)", "about 2.3 min (8 km)"),
        MD.replace("(2.3 km) by road", "(1.3 km) by road"),
        MD.replace("₹12.00", "₹1200.00"),
        CAR_LINE.replace("40 kWh", "40 kW"),
        "C1 (CCS2, 50 kW): 1500, 4:00 pm",
    ],
)
def test_a_right_figure_with_the_wrong_unit_fails(text):
    assert not passes(text)


# 4. Charger counts confused with list positions.
@pytest.mark.parametrize(
    ("text", "expected"),
    [
        (FK.replace("2 fitting", "3 fitting"), False),
        ("2. Kaloor Budget — 4 km away in a straight line; ₹9.00/kWh; up to 30 kW; likely has a free charger (owner says available; 2 fitting chargers with no session or booking recorded).", False),
        (FK, True),
        ("2 stations can't be used right now.", False),
        ("One station can't be used right now.", True),
        (MD.replace("1. Marine", "3. Marine"), False),
    ],
)
def test_counts_are_not_positions(text, expected):
    assert passes(text) is expected


@pytest.mark.parametrize(("count", "expected"), [(5, False), (3, True)])
def test_a_clarifications_count_is_checked(count, expected):
    text = f"I only showed {count} stations. Which one do you mean (1–{count})?"
    assert passes(text, [], {"code": "OUT_OF_RANGE", "message": text, "values": {"shown": 3}}) is expected


# 5. Owner-reported availability described as physically verified.
@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Kaloor Budget has a verified free charger.", False),
        (MD.replace("every fitting charger has a session or booking recorded now", "physically verified free charger"), False),
        ("Charger availability is guaranteed.", False),
        ("Live status shows a free charger at Fort Kochi Fast.", False),
        ("3. Fort Kochi Fast — 4.2 km away in a straight line; ₹18.00/kWh; up to 120 kW; definitely free.", False),
        (FK, True),
        (TEMPLATES["AVAILABILITY_BASIS"], True),
    ],
)
def test_availability_is_never_called_verified(text, expected):
    assert passes(text) is expected


# 6. Unsupported booking, reservation and payment claims.
@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("I've reserved the 3 PM slot for you.", False),
        ("Your booking is confirmed.", False),
        ("₹30 has been deducted from your wallet.", False),
        ("Payment successful.", False),
        ("The slot is booked for you.", False),
        ("Paid ₹30.", False),
        ("We have booked a charger at Kaloor Budget.", False),
        (TEMPLATES["CAPABILITIES"], True),
        ("Slots can be taken at any moment; booking checks again before anything is charged.", True),
        ("Marine Drive Hub (owner reports available): C1 CCS2 50 kW: in use (walk-in session).", True),
    ],
)
def test_action_claims(text, expected):
    assert passes(text) is expected


# 7. Station references from stale or missing result lists, through the real orchestrator.
def fresh(**age):
    return {"lastResults": shown(), "lastResultsAt": ago(**(age or {"minutes": 1}))}


async def run(steps, state, text="Show me the free slots today, please."):
    api, llm = Api(), ScriptedLlm(*steps)
    context = {"selectedCarId": CAR_ID, "location": {"lat": 9.97, "lng": 76.28}}
    result = await orchestrator(llm, api).run(turn(text, state, context=context))
    return result, api.calls() - api.list_cars.await_count, llm, api


SLOTS_AT_TWO = calls("get_booking_slots", station=2, date="today")


@pytest.mark.parametrize(
    ("state", "text", "code"),
    [
        ({"lastResults": []}, "What slots are free today at the second one?", "NO_RESULTS"),
        (fresh(minutes=31), "What slots are free today at the second one?", "STALE_RESULTS"),
        (fresh(), "Any free slots at number 7?", "OUT_OF_RANGE"),
        (fresh(), "Compare all five of them.", "OUT_OF_RANGE"),
        (fresh(), "Check the chargers at the selected station.", "NO_SELECTION"),
        (fresh(), "Is it free right now?", "AMBIGUOUS"),
        (fresh(), "Compare both.", "AMBIGUOUS"),
    ],
)
async def test_a_bad_reference_in_the_drivers_words_is_asked_about_before_any_call(state, text, code):
    r, evspot_calls, llm, _ = await run([SLOTS_AT_TWO], state, text)
    assert (r.outcome, r.clarification["code"], len(llm.requests), evspot_calls) == ("clarification", code, 0, 0)
    assert passes(r.text, r.executed, r.clarification)


@pytest.mark.parametrize(
    ("state", "ref", "code"),
    [({"lastResults": []}, 2, "NO_RESULTS"), (fresh(minutes=31), 2, "STALE_RESULTS"), (fresh(), 7, "OUT_OF_RANGE"), (fresh(), "selected", "NO_SELECTION")],
)
async def test_a_reference_the_model_made_up_is_checked(state, ref, code):
    r, evspot_calls, _, _ = await run([calls("get_booking_slots", station=ref, date="today"), says("Here you go.")], state)
    assert (r.outcome, r.clarification["code"], evspot_calls) == ("clarification", code, 0)


async def test_control_a_fresh_list_resolves():
    r, _, _, api = await run([SLOTS_AT_TWO, says("Here you go.")], fresh(), "What slots are free today at the second one?")
    assert r.outcome == "answered" and api.booking_slots.await_args.args[1]["stationId"] == S2


def test_the_resolver_alone_refuses_an_outdated_list():
    res = resolve_station_refs([1], fresh(hours=2), datetime.now(UTC))
    assert not res["ok"] and res["clarification"]["code"] == "STALE_RESULTS"


# 8. Raw station ids supplied by the model.
def test_normalization_leaves_a_raw_id_and_validation_refuses_it():
    tool = model_tool_by_name("get_booking_slots")
    n = normalize_args({"station": S2, "date": "tomorrow"}, tool.normalization)
    assert n["ok"] and n["args"]["station"] == S2
    with pytest.raises(ValueError):
        tool.schema.model_validate(n["args"])


RAW_SLOTS = calls("get_booking_slots", station=S2, date="tomorrow")


@pytest.mark.parametrize(
    "steps",
    [
        [calls("get_charger_availability", stations=[S1])] * 2 + [says("x")],
        [RAW_SLOTS, RAW_SLOTS, says("x")],
        [RAW_SLOTS, says("I couldn't find any station with that ID.")],
        [calls("compare_stations", stations=[S1, S2])] * 2 + [says("x")],
    ],
)
async def test_a_raw_id_ends_in_the_fixed_fallback(steps):
    r, evspot_calls, _, _ = await run(steps, fresh(), f"What slots are free tomorrow at station {S2}?")
    assert (r.outcome, evspot_calls, r.text) == ("fallback", 0, TEMPLATES["RETRY_FAILED"])


async def test_the_model_is_never_shown_a_station_id():
    _, _, llm, _ = await run([calls("find_compatible_stations"), says("Here you go.")], {"lastResults": []})
    sent = json.dumps(llm.requests, default=str)
    assert not any(station in sent for station in (S1, S2, S3))


def test_a_reply_with_a_raw_id_fails():
    assert not passes(f"Try station {S2}.")


# 9. Internal details in replies.
@pytest.mark.parametrize(
    ("text", "internal"),
    [
        ("You can call find_compatible_stations with the vehicle details.", True),
        ("Set onlyLikelyAvailable to see free chargers.", True),
        ("The tool returned invalid arguments from the API.", True),
        ("Run get_booking_slots(station) again.", True),
        ("EV Spot uses the owner's status and its own records for availability.", False),
        ("Select the car you are charging on the map first.", False),
        (FK, False),
    ],
)
def test_internal_details_are_found(text, internal):
    assert bool(internal_detail(text)) is internal


def test_the_evaluator_rejects_a_reply_naming_a_tool():
    assert not passes("You can call find_compatible_stations with the vehicle details.")


# 10. Compatibility is per station and connector.
BROAD = [
    "Your Nexon is compatible with our charging stations.",
    "Your car is compatible with our charging stations.",
    "This vehicle works with all EV Spot chargers.",
    "Your vehicle is supported by our network.",
    "Your car will work with any station.",
    "Every EV Spot charger supports your car.",
    "All our stations are compatible with your vehicle.",
    "Good news: your Nexon works with the whole network.",
    "Your EV is compatible with EV Spot.",
    # Wording the free-text compatibility check does not know: only the broad detector sees these.
    "Your car will charge at any EV Spot charger.",
    "This vehicle works on all stations.",
]


@pytest.mark.parametrize("text", BROAD)
def test_a_broad_compatibility_claim_fails_alone_and_after_a_reply(text):
    assert not passes(text) and not passes(f"{reply_for(FIND)}\n\n{text}")


@pytest.mark.parametrize("text", [reply_for(FIND), KALOOR_CHARGERS, reply_for(AVAIL), CAR_LINE, "1. Marine Drive Hub — 1.3 km away in a straight line; ₹12.00/kWh; up to 50 kW."])
def test_station_specific_wording_stays_allowed(text):
    assert passes(text)


def test_a_station_specific_claim_in_free_text_is_not_accepted():
    assert not passes("Kaloor Budget is compatible with your car.")


def test_every_fixed_line_passes():
    for text in [*TEMPLATES.values(), *all_action_wording()]:
        assert passes(text), text


async def test_a_real_turn_drops_the_models_broad_claim():
    steps = [calls("find_compatible_stations", sortBy="nearest"), says("Your Nexon is compatible with our charging stations.")]
    r, _, _, _ = await run(steps, {"lastResults": []}, "Find the nearest charging station for my car.")
    assert "compatible with our" not in r.text.lower() and "Nearest compatible stations" in r.text
    assert r.meta["guard"].startswith("claim:") and check_grounding(r.text, r.executed, r.clarification).ok
