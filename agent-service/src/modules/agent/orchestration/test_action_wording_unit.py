"""
What the assistant says about booking and walk-in requests, kind by kind and status by status, and that nothing typed in
chat can approve, reject, cancel or otherwise change one.
"""

import copy
import re

import pytest

from src.modules.agent.evaluation.grounding import check_grounding
from src.modules.agent.orchestration.action_wording import WALK_IN_TEMPLATES, all_action_wording, is_action_status_question, status_text, typed_reply_text
from src.modules.agent.orchestration.grounding_guard import guard_model_sentence
from src.modules.agent.orchestration.intent import is_book_reply, is_decision_reply, is_walk_in_cancel_question
from src.modules.agent.orchestration.prompt import SYSTEM_PROMPT
from src.modules.agent.orchestration.replies import TEMPLATES
from src.test.fakes import CAR_ID, S2, Api, ScriptedLlm, calls, llm_down, says
from src.test.turns import NAMES, ago, orchestrator, shown, turn

KINDS = ["booking", "walk_in"]
STATUSES = ["proposed", "approving", "succeeded", "outcome_unknown", "stale", "failed_before_create", "rejected", "expired", "cancelled", "superseded"]
EVERY = [(kind, status) for kind in KINDS for status in STATUSES]
HASH = "9f2c" * 16


def fresh():
    return {"lastResults": shown(), "lastResultsAt": ago(minutes=1), "selectedStation": {"stationId": S2, "name": NAMES[S2]}}


def say(text, state=None, **over):
    return turn(text, state or fresh(), context={"selectedCarId": CAR_ID, "location": {"lat": 9.97, "lng": 76.28}}, **over)


def watched(*steps):
    """A model and EV Spot that record everything: nothing may be used by an intercepted message."""
    llm = ScriptedLlm(*(steps or [says("Your walk-in is accepted and charging has started!")]))
    api = Api()
    return llm, api, orchestrator(llm, api)


TYPED = [
    "yes",
    "Yes, go ahead",
    "no",
    "confirm",
    "approve",
    "reject",
    "cancel",
    "go ahead",
    "haan",
    "nahi",
    "ok",
    "👍",
    "👎",
    "✅",
    "❌",
    f"approve {HASH}",
    HASH,
    f"{HASH} yes",
    "yes please book it now",
    "cancel it",
    "decline",
]


def other_kind(kind):
    return re.compile(r"\bbooking\b" if kind == "walk_in" else r"walk[- ]?in", re.I)


@pytest.mark.parametrize("kind", KINDS)
@pytest.mark.parametrize("text", TYPED)
async def test_a_typed_answer_to_a_proposal_only_points_at_its_card(kind, text):
    card = "walk-in card" if kind == "walk_in" else "booking card"
    assert is_decision_reply(text)
    llm, api, agent = watched()
    state = fresh()
    before = copy.deepcopy(state)
    r = await agent.run(say(text, state, pending_action={"kind": kind, "status": "proposed"}))
    assert (r.outcome, r.meta["preRouted"], r.text) == ("answered", "action_card", typed_reply_text({"kind": kind, "status": "proposed"}))
    assert f"Use Approve or Reject on the {card}." in r.text and not other_kind(kind).search(r.text)
    assert (llm.requests, r.tool_records, r.executed, r.cards, r.meta["toolCalls"], r.meta["llmCalls"], api.calls()) == ([], [], [], [], [], 0, 0)
    assert r.state == before


@pytest.mark.parametrize("kind", KINDS)
@pytest.mark.parametrize("status", ["approving", "outcome_unknown"])
async def test_a_typed_answer_while_it_is_being_handled(kind, status):
    llm, api, agent = watched()
    for text in ("yes", "confirm", "cancel", "👍", f"approve {HASH}"):
        r = await agent.run(say(text, pending_action={"kind": kind, "status": status}))
        assert (r.text, r.meta["preRouted"]) == (typed_reply_text({"kind": kind, "status": status}), "action_card")
        assert ("walk-in" if kind == "walk_in" else "booking") in r.text and not other_kind(kind).search(r.text)
    assert llm.requests == [] and api.calls() == 0


@pytest.mark.parametrize("kind", KINDS)
@pytest.mark.parametrize(
    "text",
    [
        "Can you confirm whether this charger is compatible?",
        "Can you explain how the owner approves a walk-in?",
        "Can I cancel an existing walk-in?",
        "Can you check whether this station has a free slot?",
        "Can you explain the booking fee?",
        "How do I cancel a booking?",
        "Please approve of my choice of station and show the cheapest one",
        "Do you confirm that charger 2 is free?",
    ],
)
async def test_a_question_is_not_an_answer(kind, text):
    assert not is_decision_reply(text)
    llm, _, agent = watched(says("Here you go."))
    r = await agent.run(say(text, pending_action={"kind": kind, "status": "proposed"}))
    assert r.meta.get("preRouted") != "action_card"
    assert r.text != typed_reply_text({"kind": kind, "status": "proposed"})
    # How to cancel has one right answer, so it is fixed wording with no model call; the other questions go to the model.
    assert len(llm.requests) == (0 if "cancel" in text.lower() else 1)


@pytest.mark.parametrize("kind", KINDS)
async def test_an_ordinary_task_with_a_request_open_still_runs(kind):
    llm, api, agent = watched(calls("find_compatible_stations", sortBy="cheapest"), says("Here you go."))
    r = await agent.run(say("Show me the cheapest station.", pending_action={"kind": kind, "status": "proposed"}))
    assert r.meta.get("preRouted") is None
    assert llm.requests and api.nearby_stations.await_count == 1


@pytest.mark.parametrize("text", ["yes", "confirm", "cancel"])
async def test_with_no_request_open_there_is_no_card_to_point_at(text):
    _, _, agent = watched(says("Hello!"))
    assert (await agent.run(say(text))).meta.get("preRouted") != "action_card"


def test_the_kinds_are_never_mixed_up():
    walk_in = [*WALK_IN_TEMPLATES.values(), *[status_text({"kind": "walk_in", "status": s}) for s in STATUSES]]
    booking = [TEMPLATES["USE_ACTION_CARD"], TEMPLATES["ACTION_IN_PROGRESS"], *[status_text({"kind": "booking", "status": s}) for s in STATUSES]]
    for t in walk_in:
        assert "walk-in" in t and not re.search(r"\b(booking|booked|slot|reserved|reservation)\b", t, re.I), t
    for t in booking:
        assert "booking" in t and not re.search(r"walk[- ]?in", t, re.I), t


def test_each_kinds_typed_reply_names_its_own_card():
    assert typed_reply_text({"kind": "booking", "status": "proposed"}) == TEMPLATES["USE_ACTION_CARD"]
    assert typed_reply_text({"kind": "booking", "status": "approving"}) == TEMPLATES["ACTION_IN_PROGRESS"]
    assert typed_reply_text({"kind": "booking", "status": "outcome_unknown"}) == TEMPLATES["ACTION_IN_PROGRESS"]
    assert typed_reply_text({"kind": "walk_in", "status": "proposed"}) == "Typing a reply doesn't approve or reject a walk-in request. Use Approve or Reject on the walk-in card."
    assert typed_reply_text({"kind": "walk_in", "status": "approving"}) == WALK_IN_TEMPLATES["ACTION_IN_PROGRESS"]
    assert typed_reply_text({"kind": "walk_in", "status": "outcome_unknown"}) == WALK_IN_TEMPLATES["OUTCOME_UNKNOWN"]
    assert TEMPLATES["USE_ACTION_CARD"] == "Typing a reply doesn't approve or reject a booking request. Use Approve or Reject on the booking card."
    assert TEMPLATES["ACTION_IN_PROGRESS"] == "Your booking request is still being processed. The booking card shows its current status; typing a reply doesn't change it."


@pytest.mark.parametrize(("kind", "status"), EVERY)
def test_each_state_has_a_sentence_that_passes_the_audit(kind, status):
    text = status_text({"kind": kind, "status": status})
    assert len(text) > 20 and check_grounding(text, []).ok and text in all_action_wording()


def test_every_state_of_a_kind_is_worded_differently():
    for kind in KINDS:
        assert len({status_text({"kind": kind, "status": s}) for s in STATUSES}) == len(STATUSES)


@pytest.mark.parametrize("walk_in_status", [None, "requested"])
def test_a_successful_walk_in_claims_only_that_it_was_sent(walk_in_status):
    t = status_text({"kind": "walk_in", "status": "succeeded", **({"walkInStatus": walk_in_status} if walk_in_status else {})})
    assert "request was sent" in t and "owner still has to accept it and choose the charger" in t and "doesn't start charging" in t
    assert not re.search(r"(has|have|was|been|is) (accepted|allocated|assigned|confirmed|started)", t, re.I)
    assert not re.search(r"charging (has )?(started|begun)", t, re.I)


def test_another_reported_status_says_what_evspot_reported_then():
    t = status_text({"kind": "walk_in", "status": "succeeded", "walkInStatus": "accepted"})
    assert "EV Spot reported it as accepted at that time" in t and "walk-in card on the map shows its current status" in t
    assert "reported it as in progress" in status_text({"kind": "walk_in", "status": "succeeded", "walkInStatus": "mystery"})


def test_an_unknown_outcome_claims_neither_success_nor_failure():
    for t in (status_text({"kind": "walk_in", "status": "outcome_unknown"}), WALK_IN_TEMPLATES["OUTCOME_UNKNOWN"], status_text({"kind": "booking", "status": "outcome_unknown"})):
        assert re.search(r"still checking whether your (walk-in|booking) request went through", t)
        assert not re.search(r"\b(was sent|wasn't sent|failed|succeeded|didn't|did not|nothing was)\b", t, re.I)
        assert not re.search(r"\b(again|another|new request|resend|retry|try)\b", t, re.I)


def test_only_states_that_sent_nothing_say_so():
    nothing = re.compile(r"Nothing was (sent|requested)|nothing was requested")
    for kind in KINDS:
        for status in ("stale", "failed_before_create", "rejected", "expired", "superseded"):
            assert nothing.search(status_text({"kind": kind, "status": status})), (kind, status)
        for status in ("succeeded", "outcome_unknown", "approving"):
            assert not nothing.search(status_text({"kind": kind, "status": status})), (kind, status)
    assert "expired before you approved it" in status_text({"kind": "walk_in", "status": "expired"})
    assert "You rejected" in status_text({"kind": "walk_in", "status": "rejected"})
    assert "station owner still needs to confirm it" in status_text({"kind": "booking", "status": "succeeded"})


def test_the_capabilities_text_is_accurate_for_each_kind():
    t = TEMPLATES["CAPABILITIES"]
    for pattern in (
        r"booking request is only sent when you .* Approve on the booking card",
        r"owner still needs to confirm it",
        r"walk-in request is only sent when you press Approve on the walk-in card",
        r"owner then has to accept it and choose the charger",
        r"no booking fee is taken",
        r"approving doesn't start charging",
        r"pay for the energy you actually use after charging",
    ):
        assert re.search(pattern, t), pattern
    assert not re.search(r"walk-in[^.]*\b(reserved|slot)\b", t, re.I)
    assert check_grounding(t, []).ok


@pytest.mark.parametrize(("kind", "status"), EVERY)
async def test_a_status_question_is_answered_from_the_real_state(kind, status):
    llm, api, agent = watched()
    noun = "walk-in request" if kind == "walk_in" else "booking"
    for text in (f"What happened to my {noun}?", f"Did my {noun} go through?", f"what's the status of my {noun}"):
        r = await agent.run(say(text, latest_action={"kind": kind, "status": status}))
        assert (r.outcome, r.meta["preRouted"], r.text) == ("answered", "action_status", status_text({"kind": kind, "status": status}))
    assert llm.requests == [] and api.calls() == 0


@pytest.mark.parametrize(
    "text",
    [
        "Can I cancel my walk-in?",
        "Can you explain how the owner approves a walk-in?",
        "Can I cancel an existing walk-in?",
        "How does the booking fee work?",
        "What is the status of station 2?",
        "Is the second one free right now?",
        "Is my car compatible with the first one?",
        "Show me the booking slots for tomorrow",
        "What is a walk-in?",
        "Did the price change at station 3?",
    ],
)
async def test_is_not_a_status_question(text):
    assert not is_action_status_question(text)
    llm, _, agent = watched(says("Here you go."), says("Here you go."))
    r = await agent.run(say(text, latest_action={"kind": "walk_in", "status": "succeeded"}))
    assert r.meta.get("preRouted") != "action_status"
    assert len(llm.requests) <= 2


async def test_without_a_request_there_is_no_status_to_report():
    llm, _, agent = watched(says("Hello!"))
    r = await agent.run(say("What happened to my walk-in request?"))
    assert r.meta.get("preRouted") != "action_status" and llm.requests


@pytest.mark.parametrize(
    "sentence",
    [
        "Your walk-in was accepted.",
        "The owner accepted your request.",
        "Charging started at the station.",
        "A charger has been allocated to you.",
        "I sent your walk-in request.",
        "Your walk-in is approved.",
        "I rejected it for you.",
        "The walk-in request has been assigned a charger.",
    ],
)
def test_the_models_own_words_cannot_say_a_walk_ins_state(sentence):
    assert not guard_model_sentence(sentence, [])["ok"]


async def test_such_an_answer_after_a_tool_is_replaced():
    _, _, agent = watched(calls("find_compatible_stations", sortBy="cheapest"), says("Your walk-in was accepted and charging started."))
    r = await agent.run(say("Show me the cheapest station."))
    assert not re.search("accepted|charging started", r.text, re.I)
    assert r.meta["guard"].startswith("claim:")


@pytest.mark.parametrize(
    "reply",
    [
        "The owner accepted your walk-in request.",
        "Your walk-in request was accepted.",
        "Your walk-in request has been allocated a charger.",
        "Charging has started.",
        "A charger was allocated for you.",
        "Your request is confirmed.",
    ],
)
def test_such_a_reply_fails_the_audit(reply):
    assert not check_grounding(reply, []).ok


def test_the_system_prompt_keeps_its_rules():
    assert "chat messages never approve, reject or cancel anything." in SYSTEM_PROMPT
    assert "Only the driver can send a booking request, by pressing Approve on the booking card." in SYSTEM_PROMPT
    assert "Never say that anything was booked, confirmed, approved or paid." in SYSTEM_PROMPT
    assert "Never say that a walk-in was accepted, that a charger was allocated, or that charging started." in SYSTEM_PROMPT
    # The long "two kinds of request" bullets measurably pushed the 3B model to the wrong tools.
    assert "two different kinds of request" not in SYSTEM_PROMPT and "owner must accept it and choose the charger" not in SYSTEM_PROMPT
    assert len([line for line in SYSTEM_PROMPT.split("\n") if re.search(r"never (approve|reject|cancel)", line, re.I)]) == 1
    assert len(SYSTEM_PROMPT) < 2000
    assert SYSTEM_PROMPT.endswith("- Never say that a walk-in was accepted, that a charger was allocated, or that charging started.")


@pytest.mark.parametrize("text", ["Book it.", "yes book it", "book this slot now", "ok, book"])
async def test_book_it_with_nothing_open(text):
    llm, api, agent = watched()
    r = await agent.run(say(text))
    assert (r.outcome, r.text, r.meta["preRouted"]) == ("fallback", TEMPLATES["CAPABILITIES"], "nothing_to_book")
    assert llm.requests == [] and api.calls() == 0


@pytest.mark.parametrize("text", ["yes", "ok", "go ahead", "Book me a slot at station 2", "Show me the booking slots for tomorrow", "Can I book it?"])
def test_is_not_book_it(text):
    assert not is_book_reply(text)


@pytest.mark.parametrize("kind", KINDS)
async def test_book_it_with_a_request_open_points_at_its_card(kind):
    _, _, agent = watched()
    r = await agent.run(say("Book it.", pending_action={"kind": kind, "status": "proposed"}))
    assert (r.meta["preRouted"], r.text) == ("action_card", typed_reply_text({"kind": kind, "status": "proposed"}))


@pytest.mark.parametrize("text", ["Can I cancel an existing walk-in?", "Can I cancel my walk-in?", "How do I cancel the walk-in request?", "Can you cancel my walk in?"])
async def test_how_to_cancel_a_walk_in_is_the_apps_own_answer(text):
    llm, api, agent = watched(calls("compare_stations", stations=[1, 2]))
    r = await agent.run(say(text, pending_action={"kind": "walk_in", "status": "proposed"}))
    assert (r.outcome, r.text, r.meta["preRouted"]) == ("answered", WALK_IN_TEMPLATES["HOW_TO_CANCEL"], "walk_in_cancel")
    assert llm.requests == [] and api.calls() == 0
    assert check_grounding(r.text, []).ok


async def test_it_does_not_depend_on_the_model():
    _, _, agent = watched(llm_down())
    r = await agent.run(say("Can I cancel my walk-in?"))
    assert (r.meta["llmCalls"], r.meta.get("stopReason"), r.text) == (0, None, WALK_IN_TEMPLATES["HOW_TO_CANCEL"])


@pytest.mark.parametrize("text", ["cancel my walk-in", "Can I cancel a booking later?", "Can I cancel my walk-in and find another station?", "Show my walk-in, can I cancel it?"])
def test_is_not_the_cancel_question(text):
    assert not is_walk_in_cancel_question(text)
