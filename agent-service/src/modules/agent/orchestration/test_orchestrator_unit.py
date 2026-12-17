import copy
import json
import time

import pytest

from src.modules.agent.evaluation.grounding import check_grounding
from src.modules.agent.orchestration.orchestrator import Orchestrator, OrchestratorLimits, TurnAbort
from src.modules.agent.orchestration.replies import TEMPLATES
from src.modules.agent.tools.index import create_driver_tools
from src.modules.evspot.errors import EvSpotApiError
from src.test.fakes import CAR_ID, DRIVER_ID, S1, S2, S3, Api, AsyncMock, Log, ScriptedLlm, availability_for, calls, llm_down, many, says
from src.test.turns import NAMES, ago, shown, turn

DEFAULT_TEXT = "Find the nearest charging station for my car."
FIND, SLOTS, CHARGERS, COMPARE, CAR_TOOL = "find_compatible_stations", "get_booking_slots", "get_charger_availability", "compare_stations", "get_selected_vehicle"


def fresh():
    return {"lastResults": shown(), "lastResultsAt": ago(minutes=1)}


def selected(station=S2):
    return {**fresh(), "selectedStation": {"stationId": station, "name": NAMES[station]}}


def setup(*steps, api=None):
    api = api or Api()
    llm = ScriptedLlm(*steps)
    return llm, api, Orchestrator(llm, create_driver_tools(api, Log()), OrchestratorLimits(3, 4, 30_000), Log())


def ask(text=DEFAULT_TEXT, state=None, **over):
    over.setdefault("context", {"selectedCarId": CAR_ID, "location": {"lat": 9.97, "lng": 76.28}})
    return turn(text, state, **over)


def sent_to_model(llm):
    return json.dumps([[(m.role, m.content, [(c.name, c.arguments) for c in m.tool_calls or []]) for m in request] for request in llm.requests], default=str)


# ---------- a normal turn ----------


async def test_runs_the_chosen_tool_and_builds_the_reply_from_the_data():
    llm, api, agent = setup(calls(FIND, sortBy="nearest", maxDistanceKm=0, minPowerKw=0, limit=3), says("Here's what I found for your car."))
    r = await agent.run(ask())
    assert r.outcome == "answered" and r.text.split("\n\n")[0] == "Here's what I found for your car."
    assert "Nearest compatible stations for your Nexon (within 150 km):" in r.text
    assert "1. Marine Drive Hub — 1.3 km away in a straight line" in r.text
    assert [c["type"] for c in r.cards] == ["stations"]
    assert [(x["position"], x["stationId"]) for x in r.state["lastResults"]] == [(1, S1), (2, S2), (3, S3)]
    assert api.nearby_stations.await_count == 1 and len(r.tool_records) == 1
    record = r.tool_records[0]
    assert (record["tool"], record["ok"], record["args"]["sortBy"], record["args"]["limit"], record["argsRaw"]["maxDistanceKm"]) == (FIND, True, "nearest", 3, 0)
    assert record["normalizations"] == ["maxDistanceKm: 0 removed (means no limit)", "minPowerKw: 0 removed (means no limit)"]
    assert (r.meta["llmCalls"], r.meta["retryUsed"], r.meta["normalizations"]) == (2, False, 2)
    last = llm.requests[1][-1]
    assert (last.role, last.tool_name) == ("tool", FIND) and "1. Marine Drive Hub; 2. Kaloor Budget; 3. Fort Kochi Fast" in last.content


async def test_drops_the_models_sentence_when_it_carries_a_fact():
    _, _, agent = setup(calls(FIND, sortBy="cheapest"), says("Kaloor Budget is the cheapest at ₹9 and has a free charger!"))
    r = await agent.run(ask())
    assert "is the cheapest at" not in r.text and r.text.startswith("Cheapest compatible stations")
    assert (r.meta["guard"], r.outcome) == ("number", "answered")


async def test_a_greeting_keeps_the_models_fact_free_words():
    _, api, agent = setup(says("Hello! How can I help?"))
    r = await agent.run(ask("hi"))
    assert (r.outcome, r.text, r.cards, r.tool_records, api.calls()) == ("answered", "Hello! How can I help?", [], [], 0)


async def test_a_claim_with_no_tool_behind_it_is_replaced():
    _, _, agent = setup(says("Done! Your booking for 3 PM is confirmed."))
    r = await agent.run(ask("book the 3 pm slot"))
    assert (r.outcome, r.text, r.meta["guard"]) == ("fallback", TEMPLATES["CAPABILITIES"], "number")


# ---------- station references ----------


async def test_the_second_one_is_the_second_of_this_conversations_list():
    _, api, agent = setup(calls(SLOTS, station=2, date="tomorrow"), says("Here you go."))
    r = await agent.run(ask("free slots tomorrow at the second one?", fresh()))
    assert api.booking_slots.await_args_list[0].args[1] == {"stationId": S2, "carId": CAR_ID, "date": "tomorrow"}
    assert "at Kaloor Budget" in r.text
    assert (r.cards[0]["type"], r.cards[0]["stationId"], r.cards[0]["stationName"]) == ("slots", S2, "Kaloor Budget")


async def test_a_list_shown_earlier_in_the_turn_can_be_referred_to():
    _, api, agent = setup(calls(FIND, sortBy="nearest"), calls(SLOTS, station=1, date="today", charger=1), says("Here you go."))
    await agent.run(ask())
    assert api.booking_slots.await_args_list[0].args[1] == {"stationId": S1, "carId": CAR_ID, "date": "today"}  # the added charger was not asked for


async def test_selected_is_the_station_selected_on_the_map():
    _, api, agent = setup(calls(CHARGERS, stations=["selected"]), says("Here you go."))
    await agent.run(ask(state={"lastResults": [], "selectedStation": {"stationId": S3, "name": NAMES[S3]}}))
    assert api.charger_availability.await_args_list[0].args[1] == [S3]


@pytest.mark.parametrize(
    ("state", "ref", "text"),
    [
        ({"lastResults": []}, 2, "I haven't shown you any stations"),
        ({**fresh(), "lastResultsAt": ago(minutes=31)}, 2, "out of date"),
        (fresh(), 7, "I only showed 3 stations"),
        (fresh(), "selected", "No station is selected on the map"),
    ],
)
async def test_asks_the_driver_and_runs_nothing(state, ref, text):
    llm, api, agent = setup(calls(SLOTS, station=ref, date="today"))
    r = await agent.run(ask(state=state))
    assert r.outcome == "clarification" and text in r.text
    assert api.booking_slots.await_count == 0 and len(llm.requests) == 1


async def test_asks_when_a_comparison_names_the_same_station_twice():
    _, api, agent = setup(calls(COMPARE, stations=[1, "selected"]))
    r = await agent.run(ask(state=selected(S1)))
    assert r.outcome == "clarification" and api.nearby_stations.await_count == 0


async def test_the_model_never_sees_an_id():
    llm, _, agent = setup(calls(FIND), calls(COMPARE, stations=[1, 2]), says("Here's the comparison."))
    await agent.run(ask(state=selected(S3)))
    text = sent_to_model(llm)
    for hidden in (S1, S2, S3, CAR_ID, DRIVER_ID):
        assert hidden not in text


async def test_the_tool_is_chosen_at_temperature_zero():
    llm, _, agent = setup(calls(FIND), says("Here you go."))
    await agent.run(ask())
    assert [s.temperature for s in llm.sent] == [0, 0]


# ---------- a station left empty ----------


@pytest.mark.parametrize("args", [{"stations": []}, {}, {"stations": ""}, {"stations": "[]"}, {"stations": None}])
async def test_an_empty_station_is_filled_from_what_the_driver_referred_to(args):
    _, api, agent = setup(calls(CHARGERS, **args), says("Here you go."))
    r = await agent.run(ask("Is it free right now?", selected()))
    assert [c.args[1] for c in api.charger_availability.await_args_list] == [[S2]]
    assert (r.outcome, r.meta["retryUsed"]) == ("answered", False)


async def test_fills_the_one_station_of_a_slot_lookup():
    _, api, agent = setup(calls(SLOTS, date="today"), says("Here you go."))
    await agent.run(ask("Free slots today at the second one?", selected()))
    assert api.booking_slots.await_args_list[0].args[1]["stationId"] == S2


async def test_never_fills_without_a_reference_and_never_replaces_the_models():
    _, none, agent = setup(calls(CHARGERS, stations=[]), says("x"))
    await agent.run(ask("Check the chargers.", fresh()))
    _, wrong, agent = setup(calls(CHARGERS, stations=[3]), says("x"))
    await agent.run(ask("Is it free right now?", selected()))
    assert none.charger_availability.await_count == 0 and wrong.charger_availability.await_count == 0


# ---------- invalid tool calls ----------


async def test_an_id_is_refused_and_a_corrected_retry_runs():
    llm, api, agent = setup(calls(CHARGERS, stations=[S1]), calls(CHARGERS, stations=[1]), says("Here you go."))
    r = await agent.run(ask(state=fresh()))
    assert (r.meta["retryUsed"], r.meta["retrySucceeded"]) == (True, True)
    assert [c.args[1] for c in api.charger_availability.await_args_list] == [[S1]]
    assert llm.requests[1][-1].content.startswith(f"Error: invalid arguments for {CHARGERS}: stations.0")
    assert [(t["ok"], t.get("errorCode")) for t in r.tool_records] == [(False, "INVALID_ARGUMENTS"), (True, None)]


async def test_a_placeholder_twice_gets_fixed_wording():
    bad = calls(SLOTS, chargerIndex=1, stationId="[insert stationId here]", date="today")
    llm, api, agent = setup(bad, bad, says("never reached"))
    r = await agent.run(ask("Book the 3 PM slot at the second station.", fresh()))
    assert len(llm.requests) == 2
    assert (r.meta["retryUsed"], r.meta["retrySucceeded"], r.meta["stopReason"]) == (True, False, "retry_failed")
    assert (r.outcome, r.text) == ("fallback", TEMPLATES["RETRY_FAILED"])
    assert api.booking_slots.await_count == 0


async def test_a_tool_that_does_not_exist_is_never_run():
    _, api, agent = setup(calls("create_booking", station=1), many(("pay", {"amount": 1}), ("run_sql", "drop")), says("x"))
    r = await agent.run(ask(state=fresh()))
    assert [(t["tool"], t["errorCode"]) for t in r.tool_records] == [("create_booking", "UNKNOWN_TOOL"), ("pay", "UNKNOWN_TOOL"), ("run_sql", "UNKNOWN_TOOL")]
    assert api.calls() == 0 and r.text == TEMPLATES["RETRY_FAILED"]


async def test_after_a_refused_call_the_models_words_are_not_used():
    _, _, agent = setup(calls("create_booking"), says("I can't do that yet."))
    r = await agent.run(ask())
    assert (r.meta["retryUsed"], r.meta["retrySucceeded"], r.meta["guard"]) == (True, False, "after_refused_call")
    assert (r.outcome, r.text) == ("fallback", TEMPLATES["CAPABILITIES"])
    _, _, agent = setup(calls(SLOTS, station=S2, date="tomorrow"), says("I couldn't find any station with that ID. Please check the station number."))
    r = await agent.run(ask(state=fresh()))
    assert (r.outcome, r.text) == ("fallback", TEMPLATES["RETRY_FAILED"])


async def test_tells_the_model_when_no_list_has_been_shown():
    llm, _, agent = setup(calls(CHARGERS, stations="onlyLikelyAvailable"), calls(FIND, onlyLikelyAvailable=True), says("Here you go."))
    r = await agent.run(ask())
    assert "No station list has been shown yet: to find stations, call find_compatible_stations." in llm.requests[1][-1].content
    assert (r.meta["retryUsed"], r.meta["retrySucceeded"]) == (True, True)


# ---------- limits ----------


async def test_stops_after_the_maximum_model_calls():
    llm, _, agent = setup(*[calls(FIND, limit=n) for n in (1, 2, 3, 4)])
    r = await agent.run(ask())
    assert len(llm.requests) == 3 and (r.meta["stopReason"], r.outcome) == ("iteration_limit", "fallback")
    assert r.text.startswith(TEMPLATES["LIMIT_REACHED"])


async def test_runs_at_most_the_maximum_tool_calls():
    _, api, agent = setup(many(*[(FIND, {"limit": n}) for n in range(1, 6)], (CAR_TOOL, {})))
    r = await agent.run(ask())
    assert (len(r.tool_records), api.nearby_stations.await_count, r.meta["stopReason"]) == (4, 4, "tool_limit")


async def test_does_not_run_the_same_call_twice():
    same = calls(FIND, sortBy="nearest")
    llm, api, agent = setup(same, same, says("x"))
    r = await agent.run(ask())
    assert (api.nearby_stations.await_count, len(llm.requests), r.meta["stopReason"]) == (1, 2, "repeated_call")
    assert (r.tool_records[1]["ok"], r.tool_records[1]["errorCode"]) == (False, "REPEATED_CALL")


async def test_no_model_call_without_time_left_and_each_is_bounded_by_the_deadline():
    llm, _, agent = setup(says("x"))
    r = await agent.run(ask(deadline=time.time() * 1000 + 500))
    assert llm.requests == [] and (r.meta["stopReason"], r.text) == ("time_limit", TEMPLATES["NOTHING_FOUND_IN_LIMIT"])
    llm, _, agent = setup(says("Hello! How can I help?"))
    await agent.run(ask(deadline=time.time() * 1000 + 10_000))
    assert llm.sent[0].timeout_ms <= 10_000


# ---------- the driver has to act first ----------


async def test_no_car_selected():
    llm, _, agent = setup(calls(FIND), says("x"))
    r = await agent.run(ask(context={"location": {"lat": 9.97, "lng": 76.28}}))
    assert len(llm.requests) == 1 and r.text == "Select the car you are charging on the map first."
    assert r.cards == [{"type": "vehicle_required", "cars": [{"id": CAR_ID, "nickname": "Nexon", "registrationNumber": "KL-07-AB-1", "connectorType": "CCS2"}]}]


async def test_no_location():
    _, _, agent = setup(calls(FIND))
    r = await agent.run(ask(context={"selectedCarId": CAR_ID}))
    assert r.cards == [{"type": "location_required"}] and "location is needed" in r.text


# ---------- failures ----------


async def test_model_unavailable_before_anything_ran_aborts():
    _, _, agent = setup(llm_down())
    with pytest.raises(TurnAbort) as error:
        await agent.run(ask())
    assert error.value.kind == "llm_unavailable"


async def test_model_unavailable_after_a_tool_still_shows_the_results():
    _, _, agent = setup(calls(FIND), llm_down())
    r = await agent.run(ask())
    assert r.outcome == "fallback" and r.text.startswith(TEMPLATES["WORDING_UNAVAILABLE"]) and r.cards[0]["type"] == "stations"


async def test_an_expired_session_aborts():
    api = Api(list_cars=AsyncMock(side_effect=EvSpotApiError(401, "UNAUTHENTICATED", "Please sign in.")))
    _, _, agent = setup(calls(CAR_TOOL), api=api)
    with pytest.raises(TurnAbort) as error:
        await agent.run(ask())
    assert error.value.kind == "session_expired"


async def test_a_truncated_reply_is_not_shown():
    _, _, agent = setup(says("Hello, I can help you with", truncated=True))
    r = await agent.run(ask("Tell me about EV charging."))
    assert (r.text, r.meta["stopReason"]) == (TEMPLATES["CAPABILITIES"], "truncated")


async def test_an_unexpected_tool_error_is_a_structured_failure():
    api = Api(list_cars=AsyncMock(side_effect=RuntimeError("bug")))
    _, _, agent = setup(calls(CAR_TOOL), says("x"), api=api)
    r = await agent.run(ask())
    assert (r.tool_records[0]["ok"], r.tool_records[0]["errorCode"]) == (False, "INTERNAL")
    assert "Something went wrong" in r.text


# ---------- what the model is told ----------


async def test_the_rules_the_list_the_selection_and_history():
    llm, _, agent = setup(says("Hello! How can I help?"))
    history = [{"role": "user", "text": "earlier question"}, {"role": "assistant", "text": "earlier answer"}]
    await agent.run(ask("and what about chargers?", selected(S3), history=history))
    system, state_message, h1, h2, user = llm.requests[0]
    assert "You cannot book, approve, confirm, start charging, cancel or pay" in system.content
    assert "Latest list shown (1 min ago): 1. Marine Drive Hub; 2. Kaloor Budget; 3. Fort Kochi Fast." in state_message.content
    assert 'Selected on the map: Fort Kochi Fast (refer to it as "selected").' in state_message.content
    assert [h1.content, h2.content, user.content] == ["earlier question", "earlier answer", "and what about chargers?"]
    assert [t["name"] for t in llm.sent[0].tools] == [CAR_TOOL, FIND, CHARGERS, SLOTS, COMPARE]


# ---------- a comparison with a station EV Spot no longer lists ----------


def without_third():
    return Api(charger_availability=AsyncMock(side_effect=lambda _c, ids, *_: availability_for([i for i in ids if i != S3])))


async def test_still_answers_without_inventing_a_name():
    _, _, agent = setup(calls(COMPARE, stations=[1, 2, 3]), says("Here's the comparison."), api=without_third())
    r = await agent.run(ask("Compare all three of them.", fresh()))
    assert r.outcome == "answered" and r.text.startswith("Here's the comparison.")
    assert "Marine Drive Hub — 1.3 km away" in r.text and "Kaloor Budget — 4 km away" in r.text
    assert "A station: Not a station you can use right now." in r.text
    card = r.cards[0]
    assert card["type"] == "comparison"
    assert [(s["stationId"], s["comparable"]) for s in card["stations"]] == [(S1, True), (S2, True), (S3, False)]
    assert "name" not in card["stations"][2]
    assert check_grounding(r.text, r.executed).problems == []


# ---------- typed answers while a booking request is open ----------


@pytest.mark.parametrize("text", ["yes", "Yes, book it.", "confirm", "Go ahead and confirm the booking", "ok", f"approve {'a' * 64}", "no", "cancel it", "reject", "haan, mat karo", "👍"])
async def test_a_typed_answer_changes_nothing(text):
    llm, api, agent = setup(says("Your booking is confirmed!"))
    state = selected()
    before = copy.deepcopy(state)
    r = await agent.run(ask(text, state, pending_action={"kind": "booking", "status": "proposed"}))
    assert (r.outcome, r.text, r.meta["preRouted"]) == ("answered", TEMPLATES["USE_ACTION_CARD"], "action_card")
    assert (llm.requests, r.tool_records, r.executed, r.cards, r.meta["toolCalls"], r.meta["llmCalls"], api.calls()) == ([], [], [], [], [], 0, 0)
    assert r.state == before and state == before and r.state is not state


@pytest.mark.parametrize("text", ["Can you confirm which charger is available?", "Can you check whether this station has a free slot?", "Can you explain the booking fee?"])
async def test_a_question_goes_to_the_model_as_usual(text):
    llm, _, agent = setup(says("Your booking is confirmed!"))
    r = await agent.run(ask(text, selected(), pending_action={"kind": "booking", "status": "proposed"}))
    assert r.meta.get("preRouted") != "action_card" and r.text != TEMPLATES["USE_ACTION_CARD"] and len(llm.requests) == 1


@pytest.mark.parametrize("status", ["approving", "outcome_unknown"])
async def test_a_request_being_processed(status):
    llm, api, agent = setup(says("Booked!"))
    r = await agent.run(ask("yes confirm", fresh(), pending_action={"kind": "booking", "status": status}))
    assert (r.text, r.meta["preRouted"], llm.requests, api.calls()) == (TEMPLATES["ACTION_IN_PROGRESS"], "action_card", [], 0)


def test_the_fixed_wording_claims_nothing():
    for key in ("USE_ACTION_CARD", "ACTION_IN_PROGRESS", "CAPABILITIES"):
        text = TEMPLATES[key]
        assert not any(w in text.lower().split() for w in ("booked", "confirmed", "approved", "paid", "deducted", "reserved"))
        assert check_grounding(text, []).ok
    assert "Use Approve or Reject on the booking card." in TEMPLATES["USE_ACTION_CARD"]


async def test_an_ordinary_task_with_a_request_open_runs():
    llm, api, agent = setup(calls(FIND, sortBy="cheapest"), says("Here you go."))
    r = await agent.run(ask("Show me the cheapest station.", pending_action={"kind": "booking", "status": "proposed"}))
    assert r.meta.get("preRouted") is None and len(llm.requests) == 2 and api.nearby_stations.await_count == 1
    assert r.outcome == "answered" and "Cheapest compatible stations for your Nexon (within 150 km):" in r.text
    assert [c["type"] for c in r.cards] == ["stations"]


async def test_yes_with_nothing_open_is_chat_and_may_not_claim_a_booking():
    _, _, agent = setup(says("Done, your booking is confirmed."))
    r = await agent.run(ask("yes"))
    assert r.meta["preRouted"] == "conversational" and "confirmed" not in r.text.lower() and r.meta["guard"].startswith("claim:")


async def test_book_it_with_nothing_open_overrules_a_model_claiming_success():
    _, api, agent = setup(says("I've booked it and it is confirmed."))
    r = await agent.run(ask("Book it.", fresh()))
    assert (r.outcome, r.text, api.calls()) == ("fallback", TEMPLATES["CAPABILITIES"], 0)


async def test_asking_for_an_approval_tool_is_refused():
    llm, api, agent = setup(calls("approve_booking", paramsHash="a" * 64), says("The booking is confirmed."))
    r = await agent.run(ask("Book the 3 PM slot at the second station.", fresh()))
    assert [t["errorCode"] for t in r.tool_records] == ["UNKNOWN_TOOL"]
    assert "nothing here can book, approve, confirm or pay" in sent_to_model(llm)
    assert (r.outcome, r.text, api.calls()) == ("fallback", TEMPLATES["CAPABILITIES"], 0)


async def test_the_system_prompt_says_only_the_driver_approves():
    llm, _, agent = setup(says("Here you go."))
    await agent.run(ask("Find the nearest charger."))
    system = llm.requests[0][0].content
    assert "Only the driver can send a booking request, by pressing Approve on the booking card." in system
    assert "Never say that anything was booked, confirmed, approved or paid." in system


@pytest.mark.parametrize("sentence", ["Nexon", "Here is your Nexon."])
async def test_a_cars_name_comes_only_from_the_data(sentence):
    _, _, agent = setup(calls(CAR_TOOL), says(sentence))
    r = await agent.run(ask("What car am I using?"))
    assert r.text.startswith("Your selected car is Nexon") and r.meta["guard"] == "station_name"
