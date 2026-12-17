"""
The architecture guards. Only the approval flows can create a booking or open a walk-in: nothing the language model can
reach may name those writes. A second kind of action adds params and results, never a second state machine, and nothing
writes an action's state except the repository's conditional transitions.
"""

import ast
import re
from pathlib import Path

from src.modules.action.models.pending_action import INDEXES
from src.modules.action.routes.action_route import create_action_router
from src.shared.config import dependencies as deps

SRC = Path(__file__).resolve().parents[2]
ACTION = "modules/action"
REPO = f"{ACTION}/repositories/pending_action_repository.py"
MODEL = f"{ACTION}/models/pending_action.py"
STATE = f"{ACTION}/rules/action_state.py"
APPROVAL = f"{ACTION}/services/approval_service.py"
WALK_IN_APPROVAL = f"{ACTION}/services/walk_in_approval_service.py"


def files(under=""):
    """Source files, tests and test helpers left out."""
    found = sorted((SRC / under).rglob("*.py"))
    return [p.relative_to(SRC).as_posix() for p in found if not p.name.startswith("test_") and p.name != "conftest.py" and "test" not in p.relative_to(SRC).parts]


def code(path):
    """The source with comments and docstrings removed, so a guard matches code and not prose."""
    tree = ast.parse((SRC / path).read_text())
    for node in ast.walk(tree):
        body = getattr(node, "body", None)
        if isinstance(body, list):
            node.body = [s for s in body if not (isinstance(s, ast.Expr) and isinstance(s.value, ast.Constant) and isinstance(s.value.value, str))] or [ast.Pass()]
    return ast.unparse(tree)


def naming(pattern, among=None):
    return [f for f in (among or files()) if re.search(pattern, code(f))]


# ---------- only the approval flows can write ----------


def test_the_models_tools_and_orchestrator_never_reach_the_writes():
    reachable = files("modules/agent/tools") + files("modules/agent/orchestration")
    assert len(reachable) > 5
    assert not naming(r"create_booking|create_walk_in|approval_service|reconcile_service|modules\.action", reachable)


def test_only_the_approval_service_calls_create_booking():
    assert naming(r"\.create_booking\(") == [APPROVAL]
    # The evaluation cases only hold the words: one is a prompt injection that asks for create_booking.
    assert naming(r"create_booking") == [APPROVAL, "modules/agent/evaluation/cases.py", "modules/evspot/evspot_api.py"]


def test_only_the_approval_views_hold_a_write():
    for view in (deps.READ_API, deps.PROPOSAL_API, deps.WALK_IN_PROPOSAL_API, deps.RECONCILE_API, deps.SESSION_READS):
        assert not [n for n in view if n.startswith("create_")]
    assert [n for n in deps.WALK_IN_APPROVAL_API if n.startswith("create_")] == ["create_walk_in"]
    assert sorted(deps.RECONCILE_API) == ["close_booking_request", "list_bookings"]


# ---------- one state machine for every kind ----------


def test_the_states_and_kinds_are_defined_in_one_file():
    assert naming(r"\b(ACTION_STATUSES|LIVE_STATUSES|BLOCKING_STATUSES|ACTION_KINDS|_EDGES)\s*(:[^=\n]+)?=(?!=)") == [STATE]
    assert naming(r"def (can_transition|assert_transition)\b") == [STATE]


def test_kind_specific_rules_have_no_states_in_them():
    status = r"""['"](proposed|approving|succeeded|rejected|expired|superseded|stale|failed_before_create|outcome_unknown|cancelled)['"]"""
    for name in ("walk_in_params", "action_kinds", "booking_params"):
        source = code(f"{ACTION}/rules/{name}.py")
        assert not re.search(status, source) and not re.search("_EDGES|transition", source), name


def test_walk_in_params_have_nothing_a_booking_has():
    assert not re.search(r"\b(chargerIndex|slotDate|startsAt|socCurrent|socTarget|bookingFee|tariff|driverId|userId)\b", code(f"{ACTION}/rules/walk_in_params.py"), re.I)


def test_one_live_action_per_conversation_across_kinds():
    live = INDEXES[0].document
    assert (dict(live["key"]), live["unique"], live["partialFilterExpression"]) == ({"conversationId": 1}, True, {"live": True})


# ---------- only the repository's conditional transitions write state ----------

WRITES = r"\b(insert_one|insert_many|update_one|update_many|find_one_and_update|replace_one|find_one_and_replace|bulk_write|delete_one|delete_many|find_one_and_delete)\("


def test_only_the_repository_writes_the_actions_collection():
    users = [f for f in files() if re.search("PendingActionRepository|agent_pending_actions|pending_action import.*COLLECTION", code(f))]
    others = [f for f in users if f not in (REPO, MODEL, "shared/config/db.py")]
    assert not [f for f in others if re.search(r"agent_pending_actions|\bCOLLECTION\b.*\]\.", code(f))]
    assert REPO in naming(WRITES)
    assert not [f for f in naming(WRITES, files(ACTION)) if f != REPO]


def test_the_repository_has_exactly_the_conditional_writes():
    repo = code(REPO)

    def count(pattern):
        return len(re.findall(pattern, repo))

    # The state move and the station's decision on a succeeded booking's result. The second never sets the status.
    assert count(r"find_one_and_update\(") == 2
    assert count(r"update_one\(|replace_one\(|find_by_id_and_update\(") == 0
    assert count(r"update_many\(") == 2  # the many-mover and retention
    # The state is set in _update only (the history entry beside it records it; it does not set it).
    assert count(r"set_ = \{[^\n]*'status': to\b") == 1
    assert count(r"'status': to\b") == 2
    decision = repo[repo.index("async def record_owner_decision") : repo.index("async def reject")]
    set_block = decision[decision.index("set_") : decision.index("find_one_and_update")]
    assert "'result.ownerDecision'" in set_block and "status'" not in set_block.replace("bookingStatus", "")
    assert "'result.ownerDecision': {'$exists': False}" in decision
    # Every move, single or many, takes its allowed sources from the machine.
    assert count(r"'\$in': _legal_sources\(from_, to\)") == 2 and "assert_transition(f, to)" in repo


def test_no_other_action_code_sets_a_status():
    others = [f for f in files(ACTION) if f not in (REPO, MODEL, STATE)]
    assert len(others) > 10
    assert not naming(r"'\$set': \{[^}]*'status'", others)


# ---------- the walk-in kind ----------


def test_the_walk_in_kind_is_used_only_where_expected():
    found = set(naming(r"""['"]walk_in['"]""")) - {"modules/agent/evaluation/cases.py"}
    assert found == {
        MODEL,
        STATE,
        f"{ACTION}/rules/action_kinds.py",
        f"{ACTION}/services/walk_in_proposal_service.py",
        WALK_IN_APPROVAL,
        f"{ACTION}/dtos/walk_in_action_dto.py",
        f"{ACTION}/dtos/any_action_dto.py",
        "modules/agent/orchestration/action_wording.py",
        "modules/conversation/services/conversation_service.py",
    }
    assert not naming("(?i)walk[-_ ]?in", [APPROVAL, f"{ACTION}/services/reconcile_service.py"])
    assert not naming("(?i)walk[-_ ]?in|pending_?action", files("modules/agent/tools"))


def test_the_walk_in_routes_are_their_own():
    class Anything:
        def __getattr__(self, _):
            return lambda *a, **k: None

    routes = create_action_router(Anything(), Anything(), None, None, Anything(), Anything())
    handlers = {r.path: r.handler.__name__ for r in routes}
    assert handlers == {
        "/{id}/booking-proposals": "propose",
        "/{id}/walk-in-proposals": "propose_walk_in",
        "/{id}/actions/{actionId}/approve": "approve",
        "/{id}/actions/{actionId}/reject": "reject",
        "/{id}/walk-in-actions/{actionId}/approve": "approve_walk_in",
        "/{id}/walk-in-actions/{actionId}/reject": "reject_walk_in",
    }


def test_the_walk_in_approval_has_one_write_with_the_stored_values():
    source = code(WALK_IN_APPROVAL)
    assert not re.search("create_booking|list_bookings|close_booking_request|booking_quote|wallet_balance|booking_slots", source)
    assert "ACTION_CLAIM_LEASE_MS, 'walk_in')" in source and ".reject(driver.user_id, conversation_id, action_id, now, 'walk_in')" in source
    assert len(re.findall(r"\.create_walk_in\(driver\.credentials, _request\(a\), request_id\)", source)) == 2  # approval and same-key retry
    assert len(re.findall(r"\.create_walk_in\(", source)) == 2
    assert "{'stationId': a['params']['stationId'], 'carId': a['params']['carId'], 'clientRequestId': walk_in_request_key(a)}" in source
    key = code(f"{ACTION}/rules/walk_in_request_key.py")
    assert "walk-in:{action['driverId']}:{action['_id']}" in key
    assert not re.search("random|uuid|secrets|time|datetime|now", key)


def test_the_walk_in_proposal_makes_no_write():
    assert not naming("create_walk_in|create_booking", [f"{ACTION}/services/{n}.py" for n in ("walk_in_proposal_service", "walk_in_check", "proposal_flow", "proposal_service")])


def test_a_booking_service_names_the_booking_kind():
    source = code(APPROVAL)
    assert "ACTION_CLAIM_LEASE_MS, 'booking')" in source and ".reject(driver.user_id, conversation_id, action_id, now, 'booking')" in source
    assert "live['kind'] != 'booking'" in source
