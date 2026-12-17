"""
Fixed EV Spot answers for the session status evaluation: the driver-facing booking and walk-in DTOs (as the EV Spot server
sends them), one fixture per situation. Read through the real EvSpotApi, so the evaluation exercises the production parsing.
"""

from typing import Any

_BOOKING = {
    "id": "64b0000000000000000000b1",
    "reference": "BK-2001",
    "stationId": "64b0000000000000000000d1",
    "stationName": "Marine Drive Hub",
    "startsAt": "2026-12-11T04:30:00.000Z",
    "endsAt": "2026-12-11T05:30:00.000Z",
    "bookedAt": "2026-12-10T09:00:00.000Z",
    "socCurrent": 20,
    "socTarget": 80,
    "energyKwh": 10,
    "tariffPaisePerKwh": 1200,
    "bookingFeePaise": 5000,
    "estimatedCostPaise": 17_000,
    "amountPaise": 5000,
    "refundedPaise": 0,
    "paymentStatus": "paid",
}
_WALK_IN = {
    "id": "64b0000000000000000000a1",
    "active": True,
    "stationId": "64b0000000000000000000d2",
    "stationName": "Kaloor Budget",
    "carLabel": "Nexon",
    "tariffPaisePerKwh": 1200,
    "requestedAt": "2026-12-11T04:00:00.000Z",
}
_STARTED = "2026-12-11T05:00:00.000Z"
_FINISHED = "2026-12-11T06:00:00.000Z"
_STATION_ESTIMATE = {"startSocPercent": 20, "targetSocPercent": 80, "energyKwh": 10, "source": "station_reported_estimate"}
_BOOKING_ESTIMATE = {"startSocPercent": 20, "targetSocPercent": 80, "energyKwh": 10, "source": "booking_request_estimate"}


def _pay(**over: Any) -> dict[str, Any]:
    return {"status": "unpaid", "amountDuePaise": 12_000, "amountPaidPaise": 12_000, "revision": 0, "amountBasis": "owner_entered", **over}


def _delivered(kwh: float) -> dict[str, Any]:
    return {"energyKwh": kwh, "source": "owner_entered"}


_NOTHING_DUE = {"status": "not_due", "amountDuePaise": 0, "amountPaidPaise": 0}
_PAID = {"status": "paid", "amountDuePaise": 0, "amountPaidPaise": 11_400}
_UNPAID_WALK_IN = {
    **_WALK_IN,
    "status": "awaiting_payment",
    "payment": _pay(),
    "charging": {"state": "finished", "startedAt": _STARTED, "finishedAt": _FINISHED, "estimate": _STATION_ESTIMATE, "delivered": _delivered(9.5)},
}


def _fixture(bookings: list[Any] | None = None, walk_ins: list[Any] | None = None, **over: Any) -> dict[str, Any]:
    return {"bookings": bookings or [], "walkIns": walk_ins or [], **over}


# Each is {bookings, walkIns}; "unavailable" means the EV Spot read fails (a timeout) instead of answering.
SESSION_FIXTURES: dict[str, dict[str, Any]] = {
    # A walk-in whose charging finished and whose energy is not paid.
    "unpaid_walk_in_finished": _fixture(walk_ins=[_UNPAID_WALK_IN]),
    # A booking that finished and was paid.
    "paid_booking_finished": _fixture(
        [{**_BOOKING, "status": "completed", "payment": _pay(**_PAID), "charging": {"state": "finished", "startedAt": _STARTED, "estimate": _BOOKING_ESTIMATE, "delivered": _delivered(9.5)}}]
    ),
    # A walk-in closed by EV Spot support.
    "written_off_walk_in": _fixture(
        walk_ins=[
            {
                **_WALK_IN,
                "status": "written_off",
                "payment": _pay(status="written_off", amountDuePaise=0, amountPaidPaise=0, amountWrittenOffPaise=12_000),
                "charging": {"state": "finished", "startedAt": _STARTED, "finishedAt": _FINISHED, "delivered": _delivered(10)},
            }
        ]
    ),
    # A booking whose payment is being processed.
    "processing_booking": _fixture(
        [
            {
                **_BOOKING,
                "status": "awaiting_payment",
                "payment": _pay(status="processing"),
                "charging": {"state": "finished", "startedAt": _STARTED, "estimate": _BOOKING_ESTIMATE, "delivered": _delivered(10)},
            }
        ]
    ),
    # A confirmed booking nothing has happened to yet.
    "not_started_booking": _fixture([{**_BOOKING, "status": "confirmed", "payment": _pay(**_NOTHING_DUE), "charging": {"state": "not_started"}}]),
    # A walk-in charging now: an estimate, no delivered energy yet.
    "charging_walk_in": _fixture(
        walk_ins=[{**_WALK_IN, "status": "charging", "payment": _pay(**_NOTHING_DUE), "charging": {"state": "charging", "startedAt": _STARTED, "estimate": _STATION_ESTIMATE}}]
    ),
    # Values this service has never heard of.
    "unknown_values_walk_in": _fixture(
        walk_ins=[
            {
                **_WALK_IN,
                "status": "awaiting_payment",
                "payment": _pay(status="chargeback_review"),
                "charging": {"state": "throttled", "startedAt": _STARTED, "estimate": {**_STATION_ESTIMATE, "source": "meter_telemetry_v2"}},
            }
        ]
    ),
    # One of each, newest first: a walk-in unpaid, a booking paid.
    "both_kinds": _fixture(
        [
            {
                **_BOOKING,
                "status": "completed",
                "payment": _pay(**_PAID),
                "charging": {"state": "finished", "startedAt": _STARTED, "estimate": {"energyKwh": 10, "source": "booking_request_estimate"}, "delivered": _delivered(9.5)},
            }
        ],
        [_UNPAID_WALK_IN],
    ),
    # EV Spot cannot be read.
    "unavailable": _fixture(unavailable=True),
}
