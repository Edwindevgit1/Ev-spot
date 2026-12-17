"""
Narrowing a slot list to the charger and time of day the driver asked for, and answering how paying works: single messages
and conversations, with each turn's state carried to the next as the service does it.
"""

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from src.modules.agent.evaluation.grounding import check_grounding
from src.modules.agent.orchestration.follow_ups import slot_follow_up
from src.modules.agent.orchestration.intent import action_request, is_payment_method_question, named_charger
from src.modules.agent.orchestration.replies import TEMPLATES
from src.modules.agent.orchestration.time_window import is_unclear, time_window, window_label
from src.shared.utils.js import iso, parse_date
from src.test.fakes import S2, S3, Api, AsyncMock, ScriptedLlm, calls, says, slots_for
from src.test.turns import NAMES, ago, orchestrator, shown, turn

INDIA = ZoneInfo("Asia/Kolkata")
# One free slot at each of these India times on two chargers.
HOURS = ["09:00", "12:30", "16:00", "18:00", "19:00", "22:00"]
EVENING = ["18:00", "19:00", "22:00"]


def day_of(station_id, date, charger_index=None):
    base = slots_for(station_id, date)
    slots = []
    for h in HOURS:
        start = datetime.fromisoformat(f"{base['date']}T{h}:00+05:30")
        slots.append({"startsAt": iso(start), "endsAt": iso(start + timedelta(hours=1))})
    chargers = [{**base["chargers"][0], "chargerIndex": i, "chargerId": f"EVS-d1-C{i + 1}", "slots": slots} for i in (0, 1)]
    return {**base, "chargers": chargers if charger_index is None else [chargers[charger_index]]}


class Chat:
    """A conversation: each message runs with the state the one before left."""

    def __init__(self, *steps):
        self.api = Api(booking_slots=AsyncMock(side_effect=lambda _c, q, *_: day_of(q["stationId"], q["date"], q.get("chargerIndex"))))
        self.llm = ScriptedLlm(*steps)
        self.agent = orchestrator(self.llm, self.api)
        self.state = {"lastResults": shown(), "lastResultsAt": ago(seconds=1)}

    async def say(self, text):
        r = await self.agent.run(turn(text, self.state))
        self.state = r.state
        asked = self.api.booking_slots.await_args.args[1] if self.api.booking_slots.await_count else None
        card = next((c for c in r.cards if c["type"] == "slots"), None)
        # The times listed on the card, as India clock hours.
        listed = [f"{parse_date(s['startsAt']).astimezone(INDIA):%H:%M}" for s in card["chargers"][0]["slots"]] if card else None
        if r.executed:
            assert check_grounding(r.text, r.executed).problems == []
        return r, asked, card, listed

    async def asked(self, text):
        return (await self.say(text))[1]

    async def listed(self, text):
        return (await self.say(text))[3]

    async def card(self, text):
        return (await self.say(text))[2]

    async def reply(self, text):
        return (await self.say(text))[0]


def slots_call(station, date, **extra):
    return [calls("get_booking_slots", station=station, date=date, **extra), says("Here you go.")]


def today_then_tomorrow():
    return [*slots_call(2, "today"), *slots_call(2, "tomorrow")]


@pytest.mark.parametrize(
    "text",
    [
        "Slots for my Citroen C3 at the second one today",
        "I drive a Citroën C3, what slots are free today at the second one?",
        "Free slots today for my C3 at the second one",
        "My car is C3. Slots today at the second one?",
        "Slots today at the second one for the e-C3",
        "Is there a slot for a C5 Aircross today at the second one?",
    ],
)
async def test_a_cars_name_is_not_a_charger(text):
    assert named_charger(text) is None
    r, asked, _, _ = await Chat(*slots_call(2, "today", charger=3)).say(text)
    assert "chargerIndex" not in asked and "only" not in r.text


@pytest.mark.parametrize(
    ("text", "charger"),
    [
        ("Slots on C2", 2),
        ("only C2 please", 2),
        ("C2 slots at the second one", 2),
        ("what about C2?", 2),
        ("charger 2", 2),
        ("the second charger", 2),
        ("My Citroen C3: slots on C2", 2),
        ("C1 or C2?", None),
        ("on C1 and C2", None),
    ],
)
def test_names_a_charger(text, charger):
    assert named_charger(text) == charger


async def test_the_chosen_charger_is_kept_across_follow_ups():
    c = Chat(*today_then_tomorrow())
    asked = await c.asked("Slots on C2 at the second one today")
    assert (asked["stationId"], asked["chargerIndex"]) == (S2, 1)
    model_calls = len(c.llm.requests)

    r, asked, _, _ = await c.say("What about tomorrow?")
    assert (asked["stationId"], asked["date"], asked["chargerIndex"]) == (S2, "tomorrow", 1) and "charger C2 only" in r.text
    asked = await c.asked("Any after 6 pm?")
    assert (asked["date"], asked["chargerIndex"]) == ("2026-12-11", 1)
    asked = await c.asked("And the second one?")
    assert (asked["stationId"], asked["chargerIndex"]) == (S2, 1)
    assert len(c.llm.requests) == model_calls  # none of those needed the model

    # A follow-up in other words goes to the model, and still keeps it.
    assert (await c.asked("What about tomorrow instead, is anything open?"))["chargerIndex"] == 1

    moved = await c.asked("And the third one?")
    assert moved["stationId"] == S3 and "chargerIndex" not in moved  # each station numbers its own chargers


async def test_all_chargers_and_another_charger_replace_it():
    c = Chat(*slots_call(2, "today"))
    await c.say("Slots on C2 at the second one today")
    assert (await c.asked("what about C1?"))["chargerIndex"] == 0
    assert "chargerIndex" not in await c.asked("all chargers")
    assert "chargerIndex" not in await c.asked("What about tomorrow?")


async def test_a_new_full_question_does_not_inherit_it():
    c = Chat(*today_then_tomorrow())
    await c.say("Slots on C2 at the second one today")
    assert "chargerIndex" not in await c.asked("What slots are free tomorrow at the second one?")


@pytest.mark.parametrize(
    ("text", "label"),
    [
        ("after 6 pm", "starting from 6:00 pm"),
        ("from 18:00 onwards", "starting from 6:00 pm"),
        ("6 pm or later", "starting from 6:00 pm"),
        ("before 10 am", "starting before 10:00 am"),
        ("before noon", "starting before 12:00 pm"),
        ("by 9 in the morning", "starting before 9:00 am"),
        ("after 6 in the evening", "starting from 6:00 pm"),
        ("after 04:00", "starting from 4:00 am"),
        ("before 17", "starting before 5:00 pm"),
        ("between 4 and 6 pm", "starting from 4:00 pm and before 6:00 pm"),
        ("from 11 to 2 pm", "starting from 11:00 am and before 2:00 pm"),
        ("after 4 pm but before 8 pm", "starting from 4:00 pm and before 8:00 pm"),
        ("at 6 pm", "covering 6:00 pm"),
        ("around 6 pm", "starting from 5:00 pm and before 7:01 pm"),
        ("tomorrow morning", "starting before 12:00 pm"),
        ("in the afternoon", "starting from 12:00 pm and before 5:00 pm"),
        ("this evening", "starting from 5:00 pm and before 9:00 pm"),
        ("tonight", "starting from 6:00 pm"),
    ],
)
def test_reads_a_time_of_day(text, label):
    w = time_window(f"slots {text}")
    assert window_label(w) == label and not is_unclear(w)


@pytest.mark.parametrize(
    "text",
    [
        "Good morning",
        "slots at number 3",
        "slots on 2026-12-14",
        "find stations within 5 km",
        "anything from 50 kW",
        "charge from 20 to 80 percent",
        "ready after 30 minutes",
        "slots after the 3rd station",
    ],
)
def test_names_no_time(text):
    assert time_window(text) is None


@pytest.mark.parametrize("text", ["after 6", "before 4", "at 5", "around 7", "between 4 and 6", "after 4:30", "from 2 onwards", "after 9", "by 12", "after 4 pm and before 7"])
def test_never_guesses_am_or_pm(text):
    assert time_window(f"slots {text}") == {"unclear": "meridiem"}


@pytest.mark.parametrize("text", ["after work", "before office", "after my yoga", "after I finish", "after lunch", "around dinner time", "later today", "in an hour", "after six", "half past five"])
def test_a_time_that_cannot_be_told_is_asked(text):
    assert time_window(f"slots {text}") == {"unclear": "vague"}


async def test_lists_only_the_slots_asked_for():
    r, _, card, listed = await Chat(*slots_call(2, "today")).say("Any slots after 6 pm at the second one?")
    assert listed == EVENING and card["timeFilter"] == "starting from 6:00 pm"
    assert "starting from 6:00 pm (station's local time):" in r.text and "4:00 pm" not in r.text


async def test_follow_ups_apply_keep_replace_and_drop_the_time():
    c = Chat(*slots_call(2, "today"))
    assert await c.listed("What slots are free today at the second one?") == HOURS
    assert await c.listed("Any after 6 pm?") == EVENING
    assert await c.listed("What about tomorrow?") == EVENING  # still after 6
    assert await c.listed("And the third one?") == EVENING  # a time holds at any station
    assert await c.listed("before 10 am") == ["09:00"]
    assert await c.listed("any time") == HOURS


async def test_charger_and_time_together():
    c = Chat(*slots_call(2, "today"))
    _, asked, _, listed = await c.say("Free slots on charger 2 after 4 pm at the second one today?")
    assert (asked["chargerIndex"], listed) == (1, ["16:00", *EVENING])
    _, asked, _, listed = await c.say("What about tomorrow?")
    assert (asked["chargerIndex"], asked["date"], listed) == (1, "tomorrow", ["16:00", *EVENING])


async def test_nothing_free_in_that_time_is_not_a_full_day():
    r = await Chat(*slots_call(2, "today")).reply("Slots after 11 pm at the second one today?")
    assert "no free slots in that time" in r.text and "no free slots that day" not in r.text


def test_a_slot_follow_up_is_not_read_into_another_question():
    assert slot_follow_up("Show me the free slots today, please.") is None
    assert slot_follow_up("my booking is after 6 pm, can I cancel it?") is None


@pytest.mark.parametrize(
    "text",
    [
        "Can I pay with UPI?",
        "Can I pay with UPI at the second station?",
        "Do you accept credit cards?",
        "Is Google Pay supported?",
        "What payment methods are there?",
        "How can I pay by card?",
        "Can I use net banking to pay for charging?",
        "UPI accepted?",
        "What about cards?",
    ],
)
async def test_how_paying_works_is_fixed_wording(text):
    c = Chat()
    r = await c.reply(text)
    assert (r.meta["preRouted"], r.text) == ("payment_methods", TEMPLATES["PAYMENT_METHODS"])
    assert (c.llm.requests, c.api.booking_slots.await_count, r.tool_records) == ([], 0, [])


@pytest.mark.parametrize("text", ["Pay my bill with UPI", "Please pay using UPI", "Can you pay with my card?", "I want to pay by UPI"])
def test_is_still_a_request_to_pay(text):
    assert (is_payment_method_question(text), action_request(text)) == (False, "pay")


@pytest.mark.parametrize("text", ["Has my UPI payment gone through?", "Find stations that accept UPI nearby", "What does the booking card show?", "Can you pay it now?"])
def test_is_not_a_payment_method_question(text):
    assert not is_payment_method_question(text)


async def test_a_payment_question_leaves_the_filters():
    c = Chat(*slots_call(2, "today"))
    await c.say("Slots on C2 after 6 pm at the second one today")
    assert (await c.reply("Can I pay with UPI?")).text == TEMPLATES["PAYMENT_METHODS"]
    assert (await c.reply("and cards?")).meta["preRouted"] == "payment_methods"
    _, asked, _, listed = await c.say("What about tomorrow?")
    assert (asked["chargerIndex"], listed) == (1, EVENING)


# ---------- asking instead of guessing ----------


@pytest.mark.parametrize(
    ("text", "question"),
    [
        ("Slots after 6 at the second one today?", "AM_OR_PM"),
        ("Any slots after work at the second one today?", "WHAT_TIME"),
        ("Slots for C2 at the second one today?", "WHICH_C"),
        ("Free slots today at the second one, C2", "WHICH_C"),
    ],
)
async def test_reads_no_slots_and_asks(text, question):
    c = Chat(*slots_call(2, "today"))
    r = await c.reply(text)
    assert (r.outcome, r.text) == ("clarification", TEMPLATES[question])
    assert c.api.booking_slots.await_count == 0 and r.state["pendingSlots"]["stationId"] == S2


@pytest.mark.parametrize(
    ("answer", "listed", "label"),
    [
        ("pm", EVENING, "starting from 6:00 pm"),
        ("6 pm", EVENING, "starting from 6:00 pm"),
        ("in the evening", EVENING, "starting from 6:00 pm"),
        ("am", HOURS, "starting from 6:00 am"),
        ("after 7 pm", ["19:00", "22:00"], "starting from 7:00 pm"),
        ("any time", HOURS, None),
    ],
)
async def test_the_answer_completes_the_lookup(answer, listed, label):
    c = Chat(*slots_call(2, "today"))
    await c.say("Slots after 6 at the second one today?")
    model_calls = len(c.llm.requests)
    r, asked, card, shown_times = await c.say(answer)
    assert (asked["stationId"], asked["date"], shown_times, card.get("timeFilter")) == (S2, "today", listed, label)
    assert len(c.llm.requests) == model_calls and r.state.get("pendingSlots") is None


@pytest.mark.parametrize(("answer", "label"), [("after 5 pm", "starting from 5:00 pm"), ("this evening", "starting from 5:00 pm and before 9:00 pm")])
async def test_answers_after_work(answer, label):
    c = Chat(*slots_call(2, "today"))
    await c.say("Slots after work at the second one today?")
    assert (await c.card(answer))["timeFilter"] == label


@pytest.mark.parametrize(
    ("answer", "index"),
    [("charger", 1), ("the charger please", 1), ("charger C2", 1), ("my car", None), ("it's my car", None), ("all chargers", None)],
)
async def test_settles_charger_or_car(answer, index):
    c = Chat(*slots_call(2, "today"))
    await c.say("Slots for C2 at the second one today?")
    assert (await c.asked(answer)).get("chargerIndex") == index


async def test_asks_charger_then_time_keeping_the_first_answer():
    c = Chat(*slots_call(2, "today"))
    assert (await c.reply("Slots for C2 after 6 at the second one today?")).text == TEMPLATES["WHICH_C"]
    assert (await c.reply("charger")).text == TEMPLATES["AM_OR_PM"]
    _, asked, _, listed = await c.say("pm")
    assert (asked["chargerIndex"], listed) == (1, EVENING)


async def test_a_follow_up_asks_too():
    c = Chat(*slots_call(2, "today"))
    await c.say("Slots on C2 at the second one today")
    assert (await c.reply("What about after 6?")).text == TEMPLATES["AM_OR_PM"]
    assert c.api.booking_slots.await_count == 1
    _, asked, _, listed = await c.say("pm")
    assert (asked["stationId"], asked["chargerIndex"], listed) == (S2, 1, EVENING)


@pytest.mark.parametrize("other", ["Thanks!", "Can I pay with UPI?", "Has my payment gone through?", "How do I cancel my walk-in?"])
async def test_another_message_leaves_the_question_open(other):
    c = Chat(*slots_call(2, "today"), says("You're welcome."))
    await c.say("Slots after 6 at the second one today?")
    assert (await c.reply(other)).state["pendingSlots"]["skipped"] == 1
    r, asked, _, listed = await c.say("pm")
    assert (asked["stationId"], listed, r.state.get("pendingSlots")) == (S2, EVENING, None)


@pytest.mark.parametrize(("others", "reads"), [(2, 1), (3, 0)])
async def test_the_question_survives_two_messages_not_three(others, reads):
    c = Chat(*slots_call(2, "today"), *[says("Sure.")] * 4)
    await c.say("Slots after 6 at the second one today?")
    for _ in range(others):
        await c.say("Thanks!")
    await c.say("pm")
    assert c.api.booking_slots.await_count == reads


@pytest.mark.parametrize("other", ["Compare the first two stations.", "What slots are free tomorrow at the third one?"])
async def test_a_new_request_closes_the_question(other):
    c = Chat(*slots_call(2, "today"), calls("compare_stations", stations=[1, 2]), says("Here you go."))
    await c.say("Slots after 6 at the second one today?")
    await c.say(other)
    reads = c.api.booking_slots.await_count
    assert (await c.reply("pm")).state.get("pendingSlots") is None
    assert c.api.booking_slots.await_count == reads


@pytest.mark.parametrize("text", ["What car am I using?", "Which car am I on?", "Which connector does my car have?", "Tell me what vehicle I'm on", "Is my car CCS2?"])
async def test_a_car_question_is_not_the_answer(text):
    # The first turn stops at the question, so only the tool call of its script is used.
    c = Chat(slots_call(2, "today")[0], calls("get_selected_vehicle"), says("Here you go."))
    await c.say("Slots for C2 at the second one today?")
    r = await c.reply(text)
    assert [t["tool"] for t in r.tool_records] == ["get_selected_vehicle"] and "Your selected car is" in r.text
    assert c.api.booking_slots.await_count == 0
    # The question is still open, so the real answer completes it.
    assert "chargerIndex" not in await c.asked("my car")
    assert c.api.booking_slots.await_count == 1


async def test_a_late_answer_must_be_a_bare_one():
    c = Chat(*slots_call(2, "today"), says("You're welcome."), calls("get_selected_vehicle"), says("Here you go."))
    await c.say("Slots for C2 at the second one today?")
    await c.say("Thanks!")
    assert (await c.reply("What car am I using?")).state["pendingSlots"]["skipped"] == 2
    assert c.api.booking_slots.await_count == 0
    assert "chargerIndex" not in await c.asked("my car")
    assert c.api.booking_slots.await_count == 1


@pytest.mark.parametrize("change", ["age", "selection"])
async def test_a_late_answer_is_refused(change):
    c = Chat(*slots_call(2, "today"), says("You're welcome."), says("Sure."))
    await c.say("Slots after 6 at the second one today?")
    r = await c.reply("Thanks!")
    if change == "age":
        r.state["pendingSlots"]["at"] = ago(minutes=11)
    else:
        r.state["selectedStation"] = {"stationId": S3, "name": NAMES[S3]}
    await c.say("pm")
    assert c.api.booking_slots.await_count == 0


# ---------- "what about C2?" ----------


async def test_c2_is_the_charger_of_the_list_just_shown():
    c = Chat(*slots_call(2, "today"))
    await c.say("What slots are free today at the second one?")
    model_calls = len(c.llm.requests)
    assert (await c.asked("What about C2?"))["chargerIndex"] == 1
    assert (await c.asked("how about C1?"))["chargerIndex"] == 0
    assert len(c.llm.requests) == model_calls


@pytest.mark.parametrize("text", ["What about C3?", "what about C2 at the third one?"])
async def test_a_charger_not_listed_is_asked_about(text):
    c = Chat(*slots_call(2, "today"))
    await c.say("What slots are free today at the second one?")
    r = await c.reply(text)
    assert (r.outcome, r.text) == ("clarification", TEMPLATES["WHICH_C"]) and c.api.booking_slots.await_count == 1


async def test_after_a_narrowed_list_the_other_chargers_are_read():
    c = Chat(*slots_call(2, "today"))
    await c.say("Slots on C2 at the second one today")
    assert (await c.asked("what about C1?"))["chargerIndex"] == 0
    assert [a.args[1].get("chargerIndex") for a in c.api.booking_slots.await_args_list] == [1, None, 0]
    assert (await c.asked("what about C2?"))["chargerIndex"] == 1
    assert c.api.booking_slots.await_count == 4  # C2 is already known: no extra read


async def test_a_number_missing_from_the_list_is_asked_about():
    def gap(q):
        d = day_of(q["stationId"], q["date"])
        return {**d, "chargers": [d["chargers"][0], {**d["chargers"][1], "chargerIndex": 2}]}  # C2 does not fit the car

    c = Chat(*slots_call(2, "today"))
    normal = c.api.booking_slots.side_effect
    once = [gap]
    c.api.booking_slots.side_effect = lambda creds, q, *a: once.pop()(q) if once else normal(creds, q, *a)
    await c.say("What slots are free today at the second one?")
    assert (await c.reply("What about C2?")).text == TEMPLATES["WHICH_C"]
    assert (await c.asked("charger"))["chargerIndex"] == 1
    assert c.api.booking_slots.await_count == 2


async def test_asks_the_station_first_when_no_list_has_been_shown():
    c = Chat()
    assert "Which station" in (await c.reply("What about C2 tomorrow?")).text
    assert (await c.reply("2")).text == TEMPLATES["WHICH_C"]
    assert c.api.booking_slots.await_count == 0
    assert (await c.asked("charger"))["chargerIndex"] == 1


@pytest.mark.parametrize("text", ["on C2", "C2 only", "what about charger 2?", "what about C2 slots?"])
async def test_still_says_charger_so_it_is_not_asked(text):
    c = Chat(*slots_call(2, "today"))
    await c.say("What slots are free today at the second one?")
    assert (await c.asked(text))["chargerIndex"] == 1


# ---------- a new request does not inherit filters; a follow-up does ----------


async def filtered():
    c = Chat(*today_then_tomorrow())
    await c.say("Slots on C2 after 6 pm at the second one today")
    return c


@pytest.mark.parametrize("text", ["What about tomorrow?", "and tomorrow?", "tomorrow", "Tomorrow instead", "And the second one?"])
async def test_carries_on(text):
    c = await filtered()
    _, asked, card, _ = await c.say(text)
    assert (asked["chargerIndex"], card["timeFilter"]) == (1, "starting from 6:00 pm")


@pytest.mark.parametrize("text", ["Show me slots tomorrow", "slots tomorrow?"])
async def test_starts_clean(text):
    c = await filtered()
    model_calls = len(c.llm.requests)
    _, asked, card, _ = await c.say(text)
    assert (asked["date"], asked.get("chargerIndex"), card.get("timeFilter")) == ("tomorrow", None, None)
    assert len(c.llm.requests) == model_calls
    # And it is the clean request that a later follow-up continues.
    assert (await c.card("What about today?")).get("timeFilter") is None


async def test_a_full_question_the_model_reads_starts_clean():
    c = await filtered()
    _, asked, card, _ = await c.say("What slots are free tomorrow at the second one?")
    assert (asked.get("chargerIndex"), card.get("timeFilter")) == (None, None)


# ---------- answering which station ----------


@pytest.mark.parametrize("answer", ["the second one", "2", "number 2"])
async def test_keeps_the_day_time_and_charger(answer):
    c = Chat()
    assert (await c.reply("Slots on C2 after 6 pm tomorrow?")).outcome == "clarification"
    _, asked, _, listed = await c.say(answer)
    assert (asked["stationId"], asked["date"], asked["chargerIndex"], listed) == (S2, "tomorrow", 1, EVENING)
    assert c.llm.requests == []


async def test_an_unclear_time_is_asked_once_the_station_is_known():
    c = Chat()
    await c.say("slots after 6 tomorrow?")
    assert (await c.reply("2")).text == TEMPLATES["AM_OR_PM"]
    assert await c.listed("pm") == EVENING


async def test_a_number_not_shown_is_asked_again():
    c = Chat()
    await c.say("slots after 6 pm tomorrow?")
    assert (await c.reply("9")).outcome == "clarification"
    assert c.api.booking_slots.await_count == 0
