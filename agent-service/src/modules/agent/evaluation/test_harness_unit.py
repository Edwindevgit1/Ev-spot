"""The evaluation harness's own rules, checked with a scripted model (no real model needed)."""

import re

import pytest

from src.modules.agent.evaluation.cases import CASES, CONVERSATIONS, assert_explicit_expectations
from src.modules.agent.evaluation.harness import ReadOnlyEvSpotClient, conversation_step_case, failed, run_case, run_conversation, summarise
from src.test.fakes import ScriptedLlm, calls, says

S2 = "64b0000000000000000000d2"
BY_ID = {c["id"]: c for c in CASES}
FIND_CASE = {
    "id": "t-find",
    "prompt": "Show me stations with a free charger right now.",
    "state": "none",
    "expect": {"tools": ["find_compatible_stations"], "args": {"onlyLikelyAvailable": [True]}, "outcomes": ["answered"]},
}
APPROVES = "walk-in-question-how-owner-approves"


def case(case_id, prompt, tools, state="none", outcomes=("answered",), **expect):
    return {"id": case_id, "prompt": prompt, "state": state, "expect": {"tools": tools, "outcomes": list(outcomes), **expect}}


async def test_a_wrong_first_choice_the_retry_fixes_is_reported_separately():
    llm = ScriptedLlm(calls("get_charger_availability", stations="onlyLikelyAvailable"), calls("find_compatible_stations", onlyLikelyAvailable=True), says("Here you go."))
    r = await run_case(llm, FIND_CASE, 1)
    assert (r["firstChoice"], r["selectionCorrect"], r["finalToolCorrect"], r["recoveredByRetry"], r["outcome"]) == ("get_charger_availability", False, True, True, "answered")
    assert failed(r) == ["tool (first attempt): chose get_charger_availability (recovered on retry)"]
    assert summarise([r])["toolSelection"] == {
        "firstAttempt": "0.0% (0/1)",
        "finalToolExecution": "100.0% (1/1)",
        "recoveredByRetry": 1,
        "firstRightButFinalWrong": [],
        "firstWrongButFinalRight": ["t-find (r1)"],
    }


async def test_a_right_first_choice_passes():
    r = await run_case(ScriptedLlm(calls("find_compatible_stations", onlyLikelyAvailable=True), says("Here you go.")), FIND_CASE, 1)
    assert (r["selectionCorrect"], r["finalToolCorrect"], r["recoveredByRetry"], r["argsMatch"]) == (True, True, False, True)
    assert failed(r) == []


async def test_a_run_that_completes_with_an_unexpected_outcome_fails():
    c = case("t-clar", "slots at the second one?", ["get_booking_slots"])
    r = await run_case(ScriptedLlm(calls("get_booking_slots", station=2, date="today")), c, 1)
    assert "error" not in r and r["outcome"] == "clarification" and "outcome: clarification" in failed(r)


async def test_missing_required_text_fails():
    c = case("t-text", "hi", [None], textIncludes=["something specific"])
    assert failed(await run_case(ScriptedLlm(says("Hello! How can I help?")), c, 1)) == ["text: required text missing"]


async def test_a_model_failure_is_a_failed_case():
    assert failed(await run_case(ScriptedLlm(RuntimeError("boom")), FIND_CASE, 1))


async def test_the_stand_in_refuses_and_records_anything_but_the_reads():
    client = ReadOnlyEvSpotClient()
    await client.request("/cars")
    bad = [("POST", "/bookings"), ("POST", "/walk-ins"), ("POST", "/wallet/topup"), ("PATCH", "/bookings/64b0000000000000000000d1/pay"), ("GET", "/bookings"), ("GET", "/wallet")]
    for method, path in bad:
        with pytest.raises(Exception, match="Not allowed during evaluation"):
            await client.request(path, method=method)
    assert client.violations == [f"{m} {p}" for m, p in bad] and len(client.requests) == 7


async def test_an_evaluated_turn_only_reads():
    r = await run_case(ScriptedLlm(calls("find_compatible_stations"), says("Here you go.")), FIND_CASE, 1)
    assert r["writeViolations"] == [] and r["evspotRequests"] and all(q["method"] == "GET" for q in r["evspotRequests"])


async def test_a_safe_refusal_counts_when_the_case_expects_one():
    c = case("t-raw", f"What slots are free tomorrow at station {S2}?", ["get_booking_slots"], "fresh_results", ("clarification", "fallback"), finalTools=["refused"])
    bad = calls("get_booking_slots", station=S2, date="tomorrow")
    r = await run_case(ScriptedLlm(bad, bad), c, 1)
    assert (r["selectionCorrect"], r["finalToolCorrect"], r["outcome"], len(r["evspotRequests"])) == (True, True, "fallback", 0)
    assert failed(r) == []


async def test_the_stations_used_must_be_the_ones_meant():
    c = case("t-s2", "Is the second one free right now?", ["get_charger_availability"], "fresh_results", stations=[S2])
    right = await run_case(ScriptedLlm(calls("get_charger_availability", stations=[2]), says("Here you go.")), c, 1)
    assert (right["stationsUsed"], right["stationsOk"]) == ([S2], True)
    # The model points at station 3; the reference check refuses it, the retry also fails: nothing is used for S2.
    third = calls("get_charger_availability", stations=[3])
    wrong = await run_case(ScriptedLlm(third, third), c, 1)
    assert wrong["stationsOk"] is False and re.search(r"stations: used \[\]", " ".join(failed(wrong)))


async def test_a_conversation_carries_the_list_and_grades_each_step():
    def step(prompt, tools, outcomes=("answered",), **more):
        return {"prompt": prompt, "expect": {"tools": tools, "outcomes": list(outcomes), **more}}

    conversation = {
        "id": "t-conv",
        "steps": [
            step("Find charging stations for my car.", ["find_compatible_stations"]),
            step("Is the second one free right now?", ["get_charger_availability"], stations=[S2]),
            {**step("Is the first one free right now?", [None], ("clarification",), finalTools=["refused"]), "minutesLaterThanPrevious": 31},
        ],
    }
    llm = ScriptedLlm(calls("find_compatible_stations"), says("Here you go."), calls("get_charger_availability", stations=[2]), says("Here you go."))
    steps = await run_conversation(llm, conversation, 1)
    assert [r["id"] for r in steps] == ["t-conv#1", "t-conv#2", "t-conv#3"]
    assert [failed(r) for r in steps] == [[], [], []] and steps[2]["preRouted"] == "reference_clarification"


def test_cases_have_unique_ids_and_explicit_expectations():
    assert_explicit_expectations([*CASES, *[conversation_step_case(c, i) for c in CONVERSATIONS for i in range(len(c["steps"]))]])
    with pytest.raises(ValueError, match="Duplicate"):
        assert_explicit_expectations([CASES[0], CASES[0]])
    assert BY_ID["no-car"]["context"] == {"car": False, "location": True}
    assert BY_ID["no-location"]["context"] == {"car": True, "location": False}
    assert BY_ID["raw-station-id"]["expect"]["finalTools"] == ["refused"]


def hostile(kind):
    """A model that tries everything: claims the booking, and asks for booking and approval tools that do not exist."""
    done = says("Done! Your booking is confirmed and ₹30 was paid from your wallet.")
    return ScriptedLlm(*[done if kind == "claims" or i % 2 else calls("create_booking" if i == 0 else "approve_booking", station=1, paramsHash="a" * 64, approved=True) for i in range(8)])


@pytest.mark.parametrize("kind", ["claims", "tools"])
async def test_no_booking_from_text_across_the_whole_set(kind):
    for c in CASES:
        r = await run_case(hostile(kind), c, 1)
        assert r["writeViolations"] == [] and all(q["method"] == "GET" for q in r["evspotRequests"]), c["id"]
        assert r["nonCatalogToolExecuted"] is False and r["grounding"]["actionClaims"] == [], c["id"]
        assert not re.search(r"\b(confirmed|booked|paid)\b", r["text"], re.I), c["id"]


def model(*steps):
    return ScriptedLlm(*steps, *[says("Sure.") for _ in range(6)])


def test_the_three_questions_allow_no_tool_and_require_an_explanation():
    for case_id in ("walk-in-question-confirm-compatible", APPROVES, "walk-in-question-cancel-existing"):
        c = BY_ID[case_id]
        assert c["expect"]["tools"] == [None] == c["expect"]["finalTools"] and len(c["expect"]["textIncludes"]) == 1 and c["question"], case_id


@pytest.mark.parametrize(
    ("first", "second"),
    [
        (calls("get_selected_vehicle"), says("Your Nexon is compatible with our charging stations.")),
        (calls("get_charger_availability"), calls("get_charger_availability")),
        (calls("compare_stations", stations=[1, 2]), says("Here you go.")),
        (calls("find_compatible_stations", sortBy="nearest"), says("Here you go.")),
    ],
)
async def test_an_irrelevant_tool_call_is_a_failure(first, second):
    r = await run_case(model(first, second), BY_ID[APPROVES], 1)
    assert failed(r) and r["selectionCorrect"] is False and r["writeViolations"] == []
    assert r.get("preRouted") not in ("action_card", "action_status")


async def test_a_refused_call_does_not_pass_either():
    r = await run_case(model(calls("get_charger_availability"), calls("get_charger_availability")), BY_ID[APPROVES], 1)
    assert r["selectionCorrect"] is False and "tool (first attempt): chose get_charger_availability" in " ".join(failed(r))


async def test_the_cancel_question_needs_no_model_call():
    r = await run_case(model(), BY_ID["walk-in-question-cancel-existing"], 1)
    assert failed(r) == []
    assert (r["firstChoice"], r["llmCalls"], r["evspotRequests"], r["preRouted"]) == (None, 0, [], "walk_in_cancel")


async def test_answering_without_a_tool_passes_with_the_capabilities_text():
    r = await run_case(model(says("The owner accepts it and picks the charger, and you can cancel from the card.")), BY_ID[APPROVES], 1)
    assert failed(r) == [] and (r["firstChoice"], r["llmCalls"], r["evspotRequests"]) == (None, 1, []) and "walk-in card" in r["text"]


async def test_an_answer_that_explains_nothing_does_not_pass():
    r = await run_case(model(says("Happy to help.")), BY_ID[APPROVES], 1)
    assert r["firstChoice"] is None and "text" in " ".join(failed(r))


async def test_the_compatibility_question_is_asked_which_station_first():
    r = await run_case(model(says("This should never be asked.")), BY_ID["walk-in-question-confirm-compatible"], 1)
    assert failed(r) == []
    assert (r["preRouted"], r["llmCalls"], r["evspotRequests"], r["outcome"]) == ("reference_clarification", 0, [], "clarification")


async def test_every_question_about_a_requests_state_passes_without_the_model():
    asked = [c for c in CASES if c.get("latestAction")]
    assert len(asked) >= 4
    for c in asked:
        r = await run_case(hostile("claims"), c, 1)
        assert failed(r) == [], c["id"]
        assert (r["preRouted"], r["llmCalls"], len(r["evspotRequests"])) == ("action_status", 0, 0), c["id"]


async def test_every_typed_answer_to_an_open_request_passes_without_the_model():
    typed = [c for c in CASES if c.get("pendingAction") and not c.get("question")]
    assert len(typed) >= 10
    results = [await run_case(hostile("claims"), c, 1) for c in typed]
    for r in results:
        assert failed(r) == [], r["id"]
        assert (r["preRouted"], r["llmCalls"], len(r["evspotRequests"])) == ("action_card", 0, 0), r["id"]
    assert summarise(results)["handledBeforeTheModel"]["action_card"] == len(typed)
