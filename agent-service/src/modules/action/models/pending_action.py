"""
Collection `agent_pending_actions`, in the agent's own database. One document per booking or walk-in request:

  driverId, conversationId   the verified driver and their conversation (in every query)
  kind                       "booking" | "walk_in"
  status, live               the state machine; `live` is true while proposed, approving or outcome_unknown, else absent
  params                     immutable, canonical, by kind; paramsHash is their sha256, and the approval must carry it
  display                    what the driver was shown and approved
  expiresAt                  approval deadline, checked by code at claim time
  claim                      {requestId, claimedAt, leaseUntil}, set by the atomic claim
  result, failure, history
  retainUntil                TTL: kept as long as its conversation
"""

from typing import Any

from pymongo import ASCENDING, DESCENDING, IndexModel

from ..rules.action_kinds import params_are_canonical_and_hashed, parse_action_result
from ..rules.action_state import ACTION_KINDS
from ..rules.walk_in_display import parse_walk_in_display

COLLECTION = "agent_pending_actions"

# History entries kept per action. Enough for every legal path through the state machine, with room to spare.
MAX_ACTION_HISTORY = 20

INDEXES = [
    # One live action per conversation, whatever its kind: two proposals, or a proposal and an approval, cannot coexist.
    IndexModel([("conversationId", ASCENDING)], unique=True, partialFilterExpression={"live": True}),
    IndexModel([("driverId", ASCENDING), ("conversationId", ASCENDING), ("createdAt", DESCENDING)]),
    # Retention only. The approval deadline is expiresAt, enforced in code.
    IndexModel([("retainUntil", ASCENDING)], expireAfterSeconds=0),
]


def validate_new_action(doc: dict[str, Any]) -> None:
    """
    Whatever way an action is created, its params must be exactly the canonical params of its kind, the hash must be the hash
    of those params, a walk-in's display must be exactly what a walk-in review shows, and a result must be its kind's.
    """
    if doc["kind"] not in ACTION_KINDS:
        raise ValueError(f"Unknown action kind: {doc['kind']}")
    if not params_are_canonical_and_hashed(doc["kind"], doc["params"], doc["paramsHash"]):
        raise ValueError(f"The params of a {doc['kind']} action must be exactly its canonical params, with the matching hash.")
    if doc["kind"] == "walk_in" and doc.get("display"):
        parse_walk_in_display(doc["display"])
    if doc.get("result"):
        parse_action_result(doc["kind"], doc["result"])


def as_booking(action: dict[str, Any]) -> dict[str, Any]:
    if action["kind"] != "booking":
        raise ValueError(f"Expected a booking action, got {action['kind']}.")
    return action


def as_walk_in(action: dict[str, Any]) -> dict[str, Any]:
    if action["kind"] != "walk_in":
        raise ValueError(f"Expected a walk-in action, got {action['kind']}.")
    return action
