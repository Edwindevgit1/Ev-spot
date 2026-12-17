"""
Reads the driver's own payment and charging status from EV Spot, for the deterministic status route (orchestrator.py).
Deliberately not a model tool. It takes only the two list reads, as functions, so it has no way to create, pay, correct or
control anything. EV Spot answers each read with the calling driver's own sessions only.
"""

from collections.abc import Awaitable, Callable
from typing import Any

from src.modules.evspot.errors import EvSpotApiError, EvSpotUnavailableError
from src.shared.utils.js import compact, parse_date, to_ms
from src.shared.utils.logger import ILogger

# The most sessions one answer covers: the newest ones.
MAX_SESSIONS = 4

Read = Callable[[Any, str | None], Awaitable[list[dict[str, Any]]]]


def _when(text: str) -> int:
    parsed = parse_date(text)
    return to_ms(parsed) if parsed else 0


def _booking_row(b: dict[str, Any]) -> dict[str, Any]:
    return compact(
        {
            "kind": "booking",
            "reference": b["reference"],
            "stationName": b["stationName"],
            "status": b["status"],
            "recordedAt": b["bookedAt"],
            "payment": b.get("payment"),
            "charging": b.get("charging"),
        }
    )


def _walk_in_row(w: dict[str, Any]) -> dict[str, Any]:
    return compact({"kind": "walk-in", "stationName": w["stationName"], "status": w["status"], "recordedAt": w["requestedAt"], "payment": w.get("payment"), "charging": w.get("charging")})


class SessionStatusReader:
    def __init__(self, bookings: Read, walk_ins: Read, logger: ILogger):
        self._bookings = bookings
        self._walk_ins = walk_ins
        self._logger = logger

    async def read(self, driver: Any, kind: str | None, request_id: str | None = None) -> dict[str, Any]:
        """{"ok": True, "data"} or {"ok": False, "code": "SESSION_EXPIRED" | "UNVERIFIED", "reason"}."""
        import asyncio

        async def none() -> list[dict[str, Any]]:
            return []

        try:
            # Either read failing fails the whole answer: a half answer ("no walk-ins") could be taken for a fact.
            bookings, walk_ins = await asyncio.gather(
                self._bookings(driver.credentials, request_id) if kind != "walk-in" else none(),
                self._walk_ins(driver.credentials, request_id) if kind != "booking" else none(),
            )
            rows = sorted([*map(_booking_row, bookings), *map(_walk_in_row, walk_ins)], key=lambda r: _when(r["recordedAt"]), reverse=True)
            return {"ok": True, "data": {"sessions": rows[:MAX_SESSIONS], "olderNotShown": max(0, len(rows) - MAX_SESSIONS), "scope": kind or "both"}}
        except Exception as e:
            if isinstance(e, EvSpotApiError) and e.status == 401:
                return {"ok": False, "code": "SESSION_EXPIRED", "reason": "Your session has expired. Please sign in again."}
            if isinstance(e, EvSpotUnavailableError):
                self._logger.warn("EV Spot unavailable reading session status", {"reason": e.reason, "requestId": request_id})
                reason = f"unavailable:{e.reason}"
            else:
                self._logger.error("Reading session status failed", {"err": e, "requestId": request_id})
                reason = f"rejected:{e.status}" if isinstance(e, EvSpotApiError) else "internal"
            return {"ok": False, "code": "UNVERIFIED", "reason": reason}
