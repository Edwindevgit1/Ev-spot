"""
The pending-action state machine. Pure: no I/O. The repository only ever moves an action along an edge listed here, and
every move is a conditional update on the `from` state, so two requests cannot both move it.

 proposed ──▶ approving ──▶ succeeded | stale | failed_before_create | outcome_unknown
    │             └──▶ proposed            (EV Spot said 401: the claim is given back, nothing was sent)
    └──▶ rejected | expired | superseded | cancelled
 outcome_unknown ──▶ succeeded | failed_before_create   (reconciled against EV Spot)

Everything else is terminal. A driver who wants to try again makes a new proposal; an old one is never retried.
"""

ACTION_STATUSES = ("proposed", "approving", "succeeded", "rejected", "expired", "superseded", "stale", "failed_before_create", "outcome_unknown", "cancelled")

# What an action asks for. Every kind runs through the one machine, the one collection and the one live-action slot per
# conversation: a kind adds its own params and result shapes (action_kinds.py), never states of its own.
ACTION_KINDS = ("booking", "walk_in")

_EDGES: dict[str, tuple[str, ...]] = {
    "proposed": ("approving", "rejected", "expired", "superseded", "cancelled"),
    "approving": ("succeeded", "stale", "failed_before_create", "outcome_unknown", "proposed"),
    "outcome_unknown": ("succeeded", "failed_before_create"),
    "succeeded": (),
    "rejected": (),
    "expired": (),
    "superseded": (),
    "stale": (),
    "failed_before_create": (),
    "cancelled": (),
}

# States in which an action still holds its conversation's one live slot.
LIVE_STATUSES = ("proposed", "approving", "outcome_unknown")
# States in which the booking or walk-in may already exist or be on its way: the conversation must not be deleted under them.
BLOCKING_STATUSES = ("approving", "outcome_unknown")


def is_live(status: str) -> bool:
    return status in LIVE_STATUSES


def is_terminal(status: str) -> bool:
    return not _EDGES[status]


def can_transition(from_: str, to: str) -> bool:
    return to in _EDGES[from_]


def sources_of(to: str) -> list[str]:
    """The states an action may be in for it to move to `to`."""
    return [s for s in ACTION_STATUSES if can_transition(s, to)]


class IllegalTransitionError(Exception):
    def __init__(self, from_: str, to: str):
        super().__init__(f"Illegal action transition {from_} -> {to}")
        self.from_status = from_
        self.to_status = to


def assert_transition(from_: str, to: str) -> None:
    if not can_transition(from_, to):
        raise IllegalTransitionError(from_, to)
