"""
Finds out, as the driver, whether the station rejected or cancelled a booking the agent sent, and keeps the answer on the
action. Read-only towards EV Spot, and it records a decision once: the first recording wins, so the driver is told once.
"""

from collections.abc import Callable
from typing import Any

from src.modules.evspot.booking_decision import owner_decision_of, owner_reason_of
from src.shared.utils.js import parse_date, to_ms
from src.shared.utils.logger import ILogger

# A booking the agent sent is checked for the station's decision until a day after its start: after that it is moot.
OWNER_DECISION_WINDOW_MS = 24 * 60 * 60_000


class OwnerDecisionService:
    def __init__(self, actions: Any, evspot: Any, logger: ILogger, clock: Callable[[], float]):
        self._actions = actions
        self._evspot = evspot
        self._logger = logger
        self._clock = clock

    async def record_new_decision(self, driver: Any, conversation_id: str, request_id: str | None = None) -> dict[str, Any] | None:
        """
        The booking, as EV Spot now lists it, when the station's decision on the conversation's latest booking was recorded by
        this call. None when there is nothing new to say, or EV Spot could not be read (the next read tries again).
        """
        try:
            rows = await self._actions.list_for_conversation(driver.user_id, conversation_id, 1)
            latest = rows[0] if rows else None
            if not latest or latest["kind"] != "booking" or latest["status"] != "succeeded" or not latest.get("result") or latest["result"].get("ownerDecision"):
                return None
            starts_at = parse_date(latest["params"]["startsAt"])
            if starts_at is None or not to_ms(starts_at) > self._clock() - OWNER_DECISION_WINDOW_MS:
                return None

            booking_id = latest["result"]["bookingId"]
            found = next((b for b in await self._evspot.list_bookings(driver.credentials, request_id) if b["id"] == booking_id), None)
            decision = owner_decision_of(found) if found else None
            if not found or not decision:
                return None

            reason = owner_reason_of(found)
            recorded = await self._actions.record_owner_decision(
                driver.user_id,
                str(latest["_id"]),
                {"ownerDecision": decision, "bookingStatus": found["status"], **({"ownerReason": reason[:300]} if reason else {}), "refundedPaise": found["refundedPaise"]},
            )
            return found if recorded else None
        except Exception as e:
            self._logger.warn("Checking the station's decision on a booking failed; will try again on the next read", {"requestId": request_id, "err": str(e)})
            return None
