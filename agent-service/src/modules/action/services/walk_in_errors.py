"""
What an EV Spot call for a walk-in means for the action. The rule that matters: only a refusal EV Spot itself gave proves
the call did nothing. Anything that leaves it unclear (a timeout, a dropped connection, a 5xx, an answer in the wrong
shape) is `unknown`, and is never turned into a failure.
"""

from typing import Any

from src.modules.evspot.errors import EvSpotApiError, EvSpotUnavailableError

# Longest EV Spot message kept, as shown to the driver.
_MAX_MESSAGE = 300


def classify_walk_in_error(e: Exception) -> dict[str, Any] | None:
    if isinstance(e, EvSpotApiError):
        if e.status == 401:
            return {"kind": "session_expired"}
        if 400 <= e.status < 500:
            return {"kind": "refused", "code": e.code or f"HTTP_{e.status}", "message": str(e)[:_MAX_MESSAGE]}
        return {"kind": "unknown", "code": f"HTTP_{e.status}"}
    if isinstance(e, EvSpotUnavailableError):
        return {"kind": "unknown", "code": e.reason.upper()}
    return None


# Fixed driver-facing text for the codes this service sets itself. EV Spot's own refusals keep EV Spot's message.
WALK_IN_FAILURE_TEXT = {
    "CAR_UNAVAILABLE": "That car can't be used for a walk-in any more.",
    "STATION_UNAVAILABLE": "That station can't take walk-in requests any more.",
    "STATION_CLOSED": "That station is not taking walk-ins right now: its owner reports it busy or offline.",
    "CONNECTOR_MISMATCH": "That station has no charger that fits your car's connector any more.",
    "DETAILS_CHANGED": "The station's price changed since you reviewed it. Please review the new request.",
    "ALREADY_ACTIVE": "You already have a walk-in in progress. Finish or cancel it first: it is on the map.",
    "UPSTREAM_UNAVAILABLE": "EV Spot could not be reached, so the request was not sent.",
}

_RESULT_MESSAGES = {
    "requested": "Request sent to the station. The owner still has to accept it and choose the charger, and sending it doesn't start charging. No booking fee is taken: you pay for the energy you use, after charging.",
    "accepted": "The station owner accepted your request and reserved a charger.",
    "charging": "Charging has started.",
    "awaiting_payment": "Charging is finished. Your walk-in is waiting for payment.",
    "completed": "This walk-in is complete.",
    "rejected": "The station owner declined your request.",
    "cancelled": "This walk-in was cancelled.",
    "written_off": "EV Spot support closed this walk-in's payment. Nothing more is due.",
}


def walk_in_result_message(status: str) -> str:
    """What the driver is told of a walk-in, from EV Spot's own status and nothing else."""
    return _RESULT_MESSAGES.get(status, "Your walk-in request was sent. See it on the map.")
