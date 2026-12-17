import pytest

from src.modules.action.rules.action_state import (
    ACTION_STATUSES,
    BLOCKING_STATUSES,
    LIVE_STATUSES,
    IllegalTransitionError,
    assert_transition,
    can_transition,
    is_live,
    is_terminal,
    sources_of,
)

# The machine, written out independently of the implementation.
EXPECTED = {
    "proposed": ["approving", "rejected", "expired", "superseded", "cancelled"],
    "approving": ["succeeded", "stale", "failed_before_create", "outcome_unknown", "proposed"],
    "outcome_unknown": ["succeeded", "failed_before_create"],
    "succeeded": [],
    "rejected": [],
    "expired": [],
    "superseded": [],
    "stale": [],
    "failed_before_create": [],
    "cancelled": [],
}


def test_has_exactly_the_ten_states():
    assert sorted(ACTION_STATUSES) == sorted(EXPECTED)


@pytest.mark.parametrize("from_", list(EXPECTED))
@pytest.mark.parametrize("to", list(EXPECTED))
def test_only_the_planned_moves_are_legal(from_, to):
    legal = to in EXPECTED[from_]
    assert can_transition(from_, to) is legal
    if legal:
        assert_transition(from_, to)
    else:
        with pytest.raises(IllegalTransitionError):
            assert_transition(from_, to)


def test_terminal_states():
    assert not [s for s in ACTION_STATUSES if can_transition(s, s)]
    terminal = sorted(s for s in ACTION_STATUSES if is_terminal(s))
    assert terminal == ["cancelled", "expired", "failed_before_create", "rejected", "stale", "succeeded", "superseded"]


def test_how_states_are_reached():
    assert sources_of("approving") == ["proposed"]
    assert sorted(sources_of("succeeded")) == ["approving", "outcome_unknown"]
    assert sources_of("proposed") == ["approving"]  # only the 401 give-back
    assert sources_of("outcome_unknown") == ["approving"]


def test_live_and_blocking():
    assert sorted(LIVE_STATUSES) == ["approving", "outcome_unknown", "proposed"]
    assert sorted(BLOCKING_STATUSES) == ["approving", "outcome_unknown"]
    assert all(is_live(s) is (not is_terminal(s)) for s in ACTION_STATUSES)


def test_the_error_names_the_move():
    with pytest.raises(IllegalTransitionError, match="Illegal action transition succeeded -> approving"):
        assert_transition("succeeded", "approving")
