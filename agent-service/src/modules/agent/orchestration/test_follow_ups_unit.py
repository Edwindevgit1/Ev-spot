"""A follow-up about the slots just shown is read directly; anything else is the model's to read."""

import json

import pytest

from src.modules.agent.orchestration.follow_ups import is_follow_up, slot_follow_up
from src.test.fakes import CAR_ID, S1, S2, S3, Api, ScriptedLlm, calls, says
from src.test.turns import NAMES, ago, orchestrator, shown, turn


def after_slots():
    """A list, with free slots just shown for the second station."""
    return {"lastResults": shown(), "lastResultsAt": ago(minutes=1), "lastSlots": {"stationId": S2, "name": NAMES[S2], "date": "2026-12-10", "at": ago(seconds=30)}}


def listed():
    return {"lastResults": shown(), "lastResultsAt": ago(seconds=1)}


def setup(*steps):
    api, llm = Api(), ScriptedLlm(*steps)
    agent = orchestrator(llm, api)
    return llm, api, lambda text, state: agent.run(turn(text, state))


def asked(api):
    return [c.args[1] for c in api.booking_slots.await_args_list]


@pytest.mark.parametrize(
    ("text", "station", "date"),
    [
        ("What about tomorrow?", S2, "tomorrow"),
        ("and tomorrow?", S2, "tomorrow"),
        ("Any after 6 pm?", S2, "2026-12-10"),
        ("And the third one?", S3, "2026-12-10"),
        ("What about number 1 tomorrow?", S1, "tomorrow"),
    ],
)
async def test_reads_that_station_and_day_without_the_model(text, station, date):
    llm, api, run = setup()
    r = await run(text, after_slots())
    assert (r.meta["preRouted"], llm.requests) == ("slots_follow_up", [])
    assert asked(api) == [{"stationId": station, "carId": CAR_ID, "date": date}]
    assert [c["type"] for c in r.cards] == ["slots"] and r.state["lastSlots"]["stationId"] == station


async def test_a_time_of_day_narrows_the_slots():
    _, _, run = setup()
    r = await run("Any after 4 pm?", after_slots())  # the fake's slots start at 3:00 and 4:00 pm India time
    assert "starting from 4:00 pm" in r.text and "4:00 pm" in r.text and "3:00 pm" not in r.text


async def test_is_remembered_from_a_lookup_the_model_asked_for():
    _, _, run = setup(calls("get_booking_slots", station=2, date="today"), says("Here you go."))
    r = await run("What slots are free at the second one today?", listed())
    assert (r.state["lastSlots"]["stationId"], r.state["lastSlots"]["name"]) == (S2, NAMES[S2])


async def test_is_forgotten_once_the_driver_looks_at_something_else():
    _, _, run = setup(calls("get_charger_availability", stations=[1]), says("Here you go."))
    r = await run("Is the first one free right now?", after_slots())
    assert r.state.get("lastSlots") is None


async def test_a_full_question_before_any_slots_is_the_models():
    llm, _, run = setup(calls("get_booking_slots", station=3, date="today"), says("Here you go."))
    await run("Any free slots today at the third one?", listed())
    assert llm.requests


async def test_the_other_one_of_two_is_the_one_not_just_shown():
    _, api, run = setup()
    await run("What about the other one?", {**after_slots(), "lastResults": shown(S1, S2)})
    assert asked(api) == [{"stationId": S1, "carId": CAR_ID, "date": "2026-12-10"}]


@pytest.mark.parametrize(("text", "state"), [("What about the other one?", after_slots()), ("What about tomorrow?", listed())])
async def test_asks_which_station_reading_nothing(text, state):
    llm, api, run = setup()
    r = await run(text, state)
    assert (r.outcome, llm.requests, api.booking_slots.await_count) == ("clarification", [], 0)


async def test_slots_shown_too_long_ago_are_not_assumed():
    stale = after_slots()
    stale["lastSlots"]["at"] = ago(minutes=31)
    _, api, run = setup()
    assert (await run("What about tomorrow?", stale)).outcome == "clarification"
    assert api.booking_slots.await_count == 0


@pytest.mark.parametrize("text", ["Thanks!", "thanks for that", "Hi there", "good morning", "How are you?"])
async def test_small_talk_stays_small_talk_after_results(text):
    llm, api, run = setup(says("Happy to help."))
    r = await run(text, after_slots())
    assert r.meta["preRouted"] == "conversational" and llm.sent[0].tools is None and api.booking_slots.await_count == 0


async def test_with_nothing_shown_there_is_nothing_to_follow_up():
    _, _, run = setup(says("Hello!"))
    assert (await run("What about tomorrow?", {"lastResults": []})).meta["preRouted"] == "conversational"


async def test_another_follow_up_goes_to_the_model_with_tools_and_the_day():
    llm, _, run = setup(says("Sure."))
    await run("Show me more of those", after_slots())
    assert len(llm.sent[0].tools) == 5
    assert "Free slots were last shown for station 2 on 2026-12-10." in json.dumps([m.content for m in llm.requests[0]])


@pytest.mark.parametrize("text", ["Is the second one free right now?", "What slots are free tomorrow at the second one?", "Compare all three of them.", "tomorrow is my birthday"])
def test_is_not_a_slot_follow_up(text):
    assert slot_follow_up(text) is None


def test_thanks_is_never_a_follow_up():
    assert not is_follow_up("Thanks, that one was helpful")
