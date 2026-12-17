"""The regression store never loses a case."""

from src.modules.agent.evaluation.regression_store import migrate, update_regressions


def case(case_id):
    return {"id": case_id, "prompt": f"prompt {case_id}", "state": "none", "expect": {"tools": ["find_compatible_stations"], "outcomes": ["answered"]}}


def meta(at):
    return {"at": at, "model": "llama3.2:latest", "evaluatorVersion": 2}


def run(case_id, *why, round_=1):
    return {"id": case_id, "round": round_, "why": list(why), "text": "x"}


def test_adds_a_new_failure_with_its_reason():
    [e] = update_regressions([], [case("a")], [run("a", "tool: chose get_selected_vehicle")], meta("t1"))
    assert (e["id"], e["timesFailed"], e["reasonsSeen"], e["regression"]["firstSeen"]) == ("a", 1, ["tool: chose get_selected_vehicle"], "t1")


def test_keeps_an_entry_whose_reason_changed():
    first = update_regressions([], [case("a")], [run("a", "tool: chose X")], meta("t1"))
    [e] = update_regressions(first, [case("a")], [run("a", "outcome: fallback")], meta("t2"))
    assert e["reasonsSeen"] == ["tool: chose X", "outcome: fallback"]
    assert [f["why"][0] for f in e["failures"]] == ["tool: chose X", "outcome: fallback"] and e["regression"]["firstSeen"] == "t1"


def test_keeps_an_entry_that_passes_later():
    first = update_regressions([], [case("a")], [run("a", "tool: chose X")], meta("t1"))
    [e] = update_regressions(first, [case("a")], [run("a")], meta("t2"))
    assert (e["lastPassedAt"], e["timesFailed"]) == ("t2", 1)


def test_a_case_with_a_failing_round_is_not_marked_passed():
    [e] = update_regressions([], [case("a")], [run("a", "tool: chose X"), run("a", round_=2)], meta("t1"))
    assert e["timesFailed"] == 1 and "lastPassedAt" not in e


def test_entries_not_run_stay():
    first = update_regressions([], [case("a"), case("b")], [run("b", "args: {}")], meta("t1"))
    assert [e["id"] for e in update_regressions(first, [case("a")], [run("a")], meta("t2"))] == ["b"]


def test_carries_over_first_version_entries():
    legacy = [{**case("a"), "regression": {"firstSeen": "t0", "note": "n"}, "lastObserved": {"at": "t0", "model": "m", "why": ["tool: chose X"], "text": "x"}, "timesFailed": 2}]
    [e] = migrate(legacy)
    assert (e["timesFailed"], e["reasonsSeen"]) == (2, ["tool: chose X"]) and "lastObserved" not in e
    assert (e["failures"][0]["at"], e["failures"][0]["evaluatorVersion"]) == ("t0", 1)
