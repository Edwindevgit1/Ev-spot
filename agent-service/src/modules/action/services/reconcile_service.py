"""
The read side of resolving an unknown booking outcome, as the driver. It never decides "not made" on its own evidence (an
empty list proves nothing: a request may still be on its way or stalled at EV Spot); only EV Spot's `closed` answer, which
also stops any later request with the key, lets an action be recorded as not created. The approval service drives it.

It is given listing bookings and closing a key, and deliberately no way to create a booking.
"""

from collections.abc import Callable
from typing import Any

from src.shared.utils.js import from_ms, parse_date
from src.shared.utils.logger import ILogger

from ..models.pending_action import as_booking
from .booking_errors import FAILURE_TEXT


def request_key_of(action: dict[str, Any]) -> str:
    """The booking request key: the action id. Fixed for the action's life, so every attempt is the same request."""
    return str(action["_id"])


def result_of(booking: dict[str, Any]) -> dict[str, Any]:
    booked_at = parse_date(booking["bookedAt"])
    return {
        "bookingId": booking["id"],
        "reference": booking["reference"],
        "bookingStatus": booking["status"],
        **({"bookedAt": booked_at} if booked_at else {}),
        "bookingFeePaise": booking["bookingFeePaise"],
    }


class ReconcileService:
    def __init__(self, actions: Any, evspot: Any, logger: ILogger, clock: Callable[[], float]):
        self._actions = actions
        self._evspot = evspot
        self._logger = logger
        self._clock = clock

    async def find_booking(self, driver: Any, action: dict[str, Any], request_id: str | None = None) -> dict[str, Any] | None:
        """The booking EV Spot lists under this action's key, if any."""
        key = request_key_of(action)
        return next((b for b in await self._evspot.list_bookings(driver.credentials, request_id) if b.get("clientRequestId") == key), None)

    async def close_key(self, driver: Any, action: dict[str, Any], request_id: str | None = None) -> dict[str, Any]:
        """Asks EV Spot to close the key. Only `closed` is proof that no booking exists or can still be made."""
        return await self._evspot.close_booking_request(driver.credentials, request_key_of(action), request_id)

    async def succeeded(self, driver: Any, action: dict[str, Any], booking: dict[str, Any]) -> dict[str, Any]:
        """outcome_unknown -> succeeded, with EV Spot's booking. Once, whoever gets there first."""
        return await self._resolve(driver, action, "succeeded", {"result": result_of(booking)})

    async def not_created(self, driver: Any, action: dict[str, Any], refusal: dict[str, str] | None = None) -> dict[str, Any]:
        """Call only after EV Spot answered `closed` for the key: then nothing was made and nothing can be made under it."""
        failure = {
            "stage": "after_unknown",
            "code": (refusal or {}).get("code") or "NOT_CREATED",
            "message": (refusal or {}).get("message") or FAILURE_TEXT["NOT_CREATED"],
        }
        return await self._resolve(driver, action, "failed_before_create", {"failure": failure})

    async def _resolve(self, driver: Any, action: dict[str, Any], to: str, outcome: dict[str, Any]) -> dict[str, Any]:
        action_id = request_key_of(action)
        done = await self._actions.resolve_unknown(driver.user_id, action_id, to, outcome, from_ms(self._clock()))
        self._logger.info("Booking outcome reconciled", {"actionId": action_id, "status": done["status"] if done else "already_resolved"})
        return as_booking(done or await self._actions.find_owned(driver.user_id, action_id) or action)
