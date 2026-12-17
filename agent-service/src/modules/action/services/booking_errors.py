"""
What a POST /bookings attempt (or a failure before it) means for the action. The rule that matters: only an answer that
proves nothing was created counts as a failure. Anything ambiguous is `unknown` and is reconciled, never retried as new.
 - session_expired: EV Spot said 401. Its auth runs before any booking work, so nothing was created.
 - refused: any other 4xx. EV Spot refused the request (and returns any fee it took itself).
 - unknown: a timeout, network failure, 5xx or unreadable answer (the booking may have been made), and EV Spot's own
   409 REQUEST_IN_PROGRESS (an earlier attempt with the same key is still running there).
"""

from typing import Any

from src.modules.evspot.errors import EvSpotApiError, EvSpotUnavailableError

# Longest EV Spot message kept, as shown to the driver.
_MAX_MESSAGE = 300


def classify_booking_error(e: Exception) -> dict[str, Any] | None:
    if isinstance(e, EvSpotApiError):
        if e.status == 401:
            return {"kind": "session_expired"}
        if e.code == "REQUEST_IN_PROGRESS":
            return {"kind": "unknown", "code": "REQUEST_IN_PROGRESS"}
        if 400 <= e.status < 500:
            return {"kind": "refused", "code": e.code or f"HTTP_{e.status}", "message": str(e)[:_MAX_MESSAGE]}
        return {"kind": "unknown", "code": f"HTTP_{e.status}"}
    if isinstance(e, EvSpotUnavailableError):
        return {"kind": "unknown", "code": e.reason.upper()}
    return None


# Fixed driver-facing text for the codes this service sets itself. EV Spot's own refusals keep EV Spot's message.
FAILURE_TEXT = {
    "SLOT_UNAVAILABLE": "That slot is no longer available.",
    "DETAILS_CHANGED": "The booking details changed since you reviewed them. Please review the new request.",
    "INSUFFICIENT_BALANCE": "Your wallet balance is too low for the booking fee. Add money to your wallet and try again.",
    "UPSTREAM_UNAVAILABLE": "EV Spot could not be reached, so the request was not sent.",
    "NOT_CREATED": "The request did not go through: no booking was found in your bookings.",
}
