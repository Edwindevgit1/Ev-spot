"""
What the assistant says about the driver's booking and walk-in requests, in fixed wording only: from the request's kind
and real status (and the status EV Spot reported for a walk-in), never from the model or what the driver typed. Typing a
reply in chat approves, rejects or changes nothing: only Approve or Reject on the request's own card does.

 - A booking reserves a slot: the driver approves the booking card, and the station owner still has to confirm it.
 - A walk-in is charging now, with no slot: the owner has to accept it and choose the charger. No booking fee is taken,
   approving does not start charging, and the driver pays for the energy used after charging.

An action summary is {kind: "booking" | "walk_in", status, walkInStatus?}.
"""

from typing import Any

from src.shared.utils.js import rx

from .replies import TEMPLATES

WALK_IN_TEMPLATES = {
    "USE_ACTION_CARD": "Typing a reply doesn't approve or reject a walk-in request. Use Approve or Reject on the walk-in card.",
    "ACTION_IN_PROGRESS": "Your walk-in request is still being sent. The walk-in card shows its current status; typing a reply doesn't change it.",
    "OUTCOME_UNKNOWN": "I'm still checking whether your walk-in request went through. The walk-in card shows the result as soon as it's known; typing a reply doesn't change it.",
    "HOW_TO_CANCEL": "I can't cancel a walk-in from chat. You can cancel it yourself before charging starts: press Cancel on the walk-in card on the map, or Cancel walk-in in your profile. Nothing is charged, and the station is told. A request you haven't approved hasn't been sent to the station: use Reject on its walk-in card in this chat.",
}


def typed_reply_text(a: dict[str, Any]) -> str:
    if a["kind"] == "walk_in":
        key = "USE_ACTION_CARD" if a["status"] == "proposed" else "OUTCOME_UNKNOWN" if a["status"] == "outcome_unknown" else "ACTION_IN_PROGRESS"
        return WALK_IN_TEMPLATES[key]
    return TEMPLATES["USE_ACTION_CARD"] if a["status"] == "proposed" else TEMPLATES["ACTION_IN_PROGRESS"]


_WALK_IN_STATUS_LABEL = {
    "requested": "requested",
    "accepted": "accepted",
    "charging": "charging",
    "awaiting_payment": "awaiting payment",
    "completed": "completed",
    "rejected": "rejected",
    "cancelled": "cancelled",
    "written_off": "closed by support (nothing more is due)",
}

_BOOKING_STATUS = {
    "proposed": "Your booking request is ready for you to review. Nothing has been sent yet: use Approve or Reject on the booking card.",
    "approving": "Your booking request is being sent now. The booking card shows its current status.",
    "succeeded": "Your booking request was sent. The station owner still needs to confirm it; the booking card shows its current status.",
    "outcome_unknown": "I'm still checking whether your booking request went through. The booking card shows the result as soon as it's known.",
    "stale": "This booking request is out of date: something changed before it was sent, so nothing was requested. The booking card says what changed.",
    "failed_before_create": "Your booking request wasn't sent, so nothing was requested. The booking card says why.",
    "rejected": "You rejected this booking request. Nothing was sent to the station.",
    "expired": "This booking request expired before you approved it. Nothing was sent to the station.",
    "cancelled": "This booking request was cancelled. Nothing new will be sent.",
    "superseded": "A newer booking request replaced this one. Nothing was sent for it.",
}

_WALK_IN_STATUS = {
    "proposed": "Your walk-in request is ready for you to review. Nothing has been sent to the station yet: use Approve or Reject on the walk-in card.",
    "approving": "Your walk-in request is being sent to the station now. The walk-in card shows its current status.",
    "succeeded": "Your walk-in request was sent to the station. It is only a request: the owner still has to accept it and choose the charger, and sending it doesn't start charging. The walk-in card on the map shows its current status.",
    "outcome_unknown": "I'm still checking whether your walk-in request went through. The walk-in card shows the result as soon as it's known.",
    "stale": "This walk-in request is out of date: the car, the station or its price changed before it was sent, so nothing was requested. The walk-in card says what changed.",
    "failed_before_create": "Your walk-in request wasn't sent, so nothing was requested. The walk-in card says why.",
    "rejected": "You rejected this walk-in request. Nothing was sent to the station.",
    "expired": "This walk-in request expired before you approved it. Nothing was sent to the station.",
    "cancelled": "This walk-in request was cancelled. Nothing new will be sent.",
    "superseded": "A newer walk-in request replaced this one. Nothing was sent for it.",
}


def _walk_in_reported(status: str) -> str:
    return f"Your walk-in request was sent, and EV Spot reported it as {_WALK_IN_STATUS_LABEL.get(status, 'in progress')} at that time. The walk-in card on the map shows its current status."


def status_text(a: dict[str, Any]) -> str:
    """The request's state in fixed wording: kind and real status, plus what EV Spot reported for a walk-in."""
    if a["kind"] == "walk_in":
        reported = a.get("walkInStatus")
        if a["status"] == "succeeded" and reported and reported != "requested":
            return _walk_in_reported(reported)
        return _WALK_IN_STATUS[a["status"]]
    return _BOOKING_STATUS[a["status"]]


def all_action_wording() -> list[str]:
    """Every fixed line this module can produce, for the grounding audit."""
    return [
        *WALK_IN_TEMPLATES.values(),
        *_BOOKING_STATUS.values(),
        *_WALK_IN_STATUS.values(),
        *[_walk_in_reported(s) for s in _WALK_IN_STATUS_LABEL if s != "requested"],
        _walk_in_reported("something_else"),
    ]


_REQUEST_NOUN = rx(
    r"\b(?:my|the|that|this|last|latest)\s+(?:(?:walk[- ]?in|booking)(?!\s+(?:fees?|slots?|charges?|amount|price|prices|time|times|history|options?))(?:\s+(?:request|action|proposal))?|request|proposal)\b"
)
_STATUS_QUESTION = rx(
    r"\b(?:status|what happened|what(?:'s| is) happening|any (?:update|news)|update on|went through|go through|gone through|did (?:it|that|the|my)|has (?:it|that|the|my)|have (?:you|i) (?:sent|booked)|is (?:it|that|the|my) (?:done|sent|accepted|expired|pending|ready|rejected|cancelled|canceled|stuck)|where (?:is|are)|how(?:'s| is) (?:it|that|the|my))\b"
)


def is_action_status_question(text: str) -> bool:
    """Whether the message asks how the driver's request is going. Deterministic and read-only."""
    return bool(_REQUEST_NOUN.search(text) and _STATUS_QUESTION.search(text))
