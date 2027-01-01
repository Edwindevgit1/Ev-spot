"""Test doubles: one driver, one station with one charger, a scripted model, and an EV Spot that counts its writes."""

import copy
from dataclasses import dataclass
from typing import Any
from unittest.mock import AsyncMock

from src.modules.auth.session.driver_session import DriverSession
from src.modules.auth.session.upstream_credentials import UpstreamCredentials
from src.modules.evspot.errors import EvSpotUnavailableError
from src.modules.llm.interfaces.llm_provider import LlmChatResponse, LlmError, LlmToolCall

DRIVER_ID = "64b0000000000000000000a1"
OTHER_DRIVER_ID = "64b0000000000000000000a2"
CAR_ID = "64b0000000000000000000c1"
STATION_ID = "64b0000000000000000000d1"
STARTS_AT = "2030-01-02T09:30:00.000Z"
SLOT_DATE = "2030-01-02"
NOW_MS = 1893492000000.0  # 2030-01-01T10:00:00Z


def driver_session(user_id: str = DRIVER_ID) -> DriverSession:
    return DriverSession(user_id, "user", "Asha", UpstreamCredentials(user_id, "a.b.c"))


class Log:
    def info(self, *args: Any) -> None: ...
    def warn(self, *args: Any) -> None: ...
    def error(self, *args: Any) -> None: ...


@dataclass
class Request:
    messages: list[Any]
    tools: Any
    temperature: Any
    timeout_ms: Any = None


class ScriptedLlm:
    """Plays back scripted steps: (content, tool calls), or an exception to raise."""

    provider = model = "scripted"

    def __init__(self, *steps: Any):
        self.steps = list(steps)
        self.requests: list[list[Any]] = []
        self.sent: list[Request] = []

    async def chat(self, messages: list[Any], tools: Any = None, temperature: Any = None, timeout_ms: Any = None) -> LlmChatResponse:
        self.requests.append(copy.deepcopy(messages))
        self.sent.append(Request(self.requests[-1], copy.deepcopy(tools), temperature, timeout_ms))
        if not self.steps:
            raise AssertionError("ScriptedLlm: no more scripted responses")
        step = self.steps.pop(0)
        if isinstance(step, Exception):
            raise step
        content, calls, *truncated = step
        return LlmChatResponse(content=content, tool_calls=calls, model=self.model, truncated=bool(truncated), prompt_tokens=100, reply_tokens=10)


def says(content: str, truncated: bool = False) -> tuple[Any, ...]:
    return (content, [], True) if truncated else (content, [])


def calls(name: str, **arguments: Any) -> tuple[str, list[LlmToolCall]]:
    return "", [LlmToolCall(name, arguments)]


def many(*requests: tuple[str, Any]) -> tuple[str, list[LlmToolCall]]:
    return "", [LlmToolCall(name, arguments) for name, arguments in requests]


class FakeEvSpot:
    def __init__(self) -> None:
        self.bookings: dict[str, dict[str, Any]] = {}  # by clientRequestId
        self.create_calls: list[dict[str, Any]] = []
        self.lose_next = False  # the booking is made but the answer is lost
        self.balance = 100_000

    async def list_cars(self, *a: Any) -> list[dict[str, Any]]:
        return [{"id": CAR_ID, "nickname": "Nexon", "registrationNumber": "KL-07", "batteryKwh": 40, "connectorType": "CCS2"}]

    async def charger_availability(self, creds: Any, ids: list[str], *a: Any) -> dict[str, Any]:
        station = {"stationId": STATION_ID, "name": "Marine Drive Hub", "tariffPaisePerKwh": 1200, "ownerReportedStatus": "available", "chargers": []}
        return {"checkedAt": "2030-01-01T10:00:00.000Z", "stations": [station] if STATION_ID in ids else [], "unavailableStationIds": []}

    async def booking_slots(self, creds: Any, q: dict[str, Any], *a: Any) -> dict[str, Any]:
        slot = {"startsAt": STARTS_AT, "endsAt": "2030-01-02T10:30:00.000Z"}
        return {"stationId": STATION_ID, "date": SLOT_DATE, "chargers": [{"chargerIndex": 0, "chargerId": "C1", "connectorType": "CCS2", "powerKw": 50, "slots": [slot]}]}

    async def booking_quote(self, *a: Any) -> dict[str, Any]:
        return {"chargerIndex": 0, "chargerId": "C1", "energyKwh": 24, "tariffPaisePerKwh": 1200, "estimatedCostPaise": 28800, "amountPaise": 5000}

    async def wallet_balance(self, *a: Any) -> dict[str, Any]:
        return {"balancePaise": self.balance}

    async def create_booking(self, creds: Any, request: dict[str, Any], *a: Any) -> dict[str, Any]:
        self.create_calls.append(request)
        key = request["clientRequestId"]
        replayed = key in self.bookings
        booking = self.bookings.setdefault(
            key,
            {"id": "64b0000000000000000000b1", "reference": "BK-1", "status": "pending", "bookedAt": "2030-01-01T10:00:00.000Z", "bookingFeePaise": 5000, "clientRequestId": key},
        )
        if self.lose_next:
            self.lose_next = False
            raise EvSpotUnavailableError("timeout")
        return {"booking": booking, "replayed": replayed}

    async def list_bookings(self, *a: Any) -> list[dict[str, Any]]:
        return list(self.bookings.values())

    async def close_booking_request(self, creds: Any, key: str, *a: Any) -> dict[str, Any]:
        return {"outcome": "created", "booking": self.bookings[key]} if key in self.bookings else {"outcome": "closed"}


# ---------- the conversation tests' EV Spot: three stations around the driver ----------

S1, S2, S3 = "64b0000000000000000000d1", "64b0000000000000000000d2", "64b0000000000000000000d3"
CAR = {"id": CAR_ID, "nickname": "Nexon", "registrationNumber": "KL-07-AB-1", "batteryKwh": 40, "connectorType": "CCS2"}


def llm_down() -> LlmError:
    return LlmError("unavailable", "The model server could not be reached.")


def nearby_of(station_id: str, name: str, distance: float) -> dict[str, Any]:
    station = {
        "id": station_id,
        "code": f"EVS-{station_id[-2:]}",
        "name": name,
        "address": "Kochi",
        "latitude": 9.9 + distance / 100,
        "longitude": 76.2,
        "connectors": [{"type": "CCS2", "powerKw": 50}],
        "tariffPaisePerKwh": 1500,
        "status": "available",
    }
    return {"station": station, "distanceKm": distance, "connectorPowerKw": 50}


def avail_of(station_id: str, name: str, tariff: int, status: str, chargers: list[tuple[int | None, bool, str]]) -> dict[str, Any]:
    """Each charger is (power in kW or None, fits the car, recorded occupancy)."""
    reasons = {"in_use": "walk_in_session", "reserved": "booking_slot_now"}
    listed = [
        {
            "chargerIndex": i,
            "chargerId": f"EVS-{station_id[-2:]}-C{i + 1}",
            "connectorType": "CCS2" if fits else "Type 2",
            **({"powerKw": power} if power is not None else {}),
            "current": "DC",
            "compatibleWithCar": fits,
            "recordedOccupancy": occupancy,
            **({"occupancyReason": reasons[occupancy]} if occupancy in reasons else {}),
        }
        for i, (power, fits, occupancy) in enumerate(chargers)
    ]
    summary = {
        "chargers": len(chargers),
        "recordedFree": sum(o == "free" for _, _, o in chargers),
        "compatible": sum(f for _, f, _ in chargers),
        "recordedFreeCompatible": sum(f and o == "free" for _, f, o in chargers),
    }
    return {"stationId": station_id, "name": name, "tariffPaisePerKwh": tariff, "ownerReportedStatus": status, "chargers": listed, "summary": summary}


STATIONS = {
    S1: (nearby_of(S1, "Marine Drive Hub", 1.3), avail_of(S1, "Marine Drive Hub", 1200, "available", [(50, True, "in_use")])),
    S2: (nearby_of(S2, "Kaloor Budget", 4), avail_of(S2, "Kaloor Budget", 900, "busy", [(30, True, "free"), (22, False, "free")])),
    S3: (nearby_of(S3, "Fort Kochi Fast", 4.2), avail_of(S3, "Fort Kochi Fast", 1800, "available", [(120, True, "free"), (60, True, "free")])),
}


def availability_for(ids: list[str]) -> dict[str, Any]:
    return {
        "checkedAt": "2026-12-10T05:00:00.000Z",
        "physicalAvailability": "not_verified",
        "notice": "EV Spot has no live charger telemetry.",
        "stations": [copy.deepcopy(STATIONS[i][1]) for i in ids if i in STATIONS],
        "unavailableStationIds": [i for i in ids if i not in STATIONS],
    }


def slots_for(station_id: str, day: str) -> dict[str, Any]:
    charger = {
        "chargerIndex": 0,
        "chargerId": "EVS-d1-C1",
        "connectorType": "CCS2",
        "powerKw": 50,
        "current": "DC",
        "slots": [
            {"startsAt": "2026-12-11T09:30:00.000Z", "endsAt": "2026-12-11T10:30:00.000Z"},
            {"startsAt": "2026-12-11T10:30:00.000Z", "endsAt": "2026-12-11T11:30:00.000Z"},
        ],
        "excluded": {"past": 0, "beyondWindow": 0, "booked": 14, "driverBusy": 0},
    }
    dates = {"tomorrow": "2026-12-11", "today": "2026-12-10"}
    return {"stationId": station_id, "date": dates.get(day, day), "timeZone": "Asia/Kolkata", "slotMinutes": 60, "checkedAt": "2026-12-10T05:00:00.000Z", "chargers": [charger]}


class Api:
    """The tools' EV Spot reads, each a mock that records its calls."""

    def __init__(self, **over: AsyncMock):
        async def nearby(*_: Any) -> dict[str, Any]:
            return {"limit": 20, "truncated": False, "stations": [copy.deepcopy(STATIONS[i][0]) for i in (S1, S2, S3)]}

        async def availability(_c: Any, ids: list[str], *_: Any) -> dict[str, Any]:
            return availability_for(ids)

        async def slots(_c: Any, q: dict[str, Any], *_: Any) -> dict[str, Any]:
            return slots_for(q["stationId"], q["date"])

        self.list_cars = over.get("list_cars") or AsyncMock(side_effect=lambda *_: [dict(CAR)])
        self.map_stations = over.get("map_stations") or AsyncMock(return_value=[])
        self.nearby_stations = over.get("nearby_stations") or AsyncMock(side_effect=nearby)
        self.charger_availability = over.get("charger_availability") or AsyncMock(side_effect=availability)
        self.booking_slots = over.get("booking_slots") or AsyncMock(side_effect=slots)
        self.favorite_stations = over.get("favorite_stations") or AsyncMock(return_value={"stationIds": [], "stations": []})
        self.driving_route = over.get("driving_route") or AsyncMock(return_value={"distanceMeters": 2345, "durationSeconds": 421})

    def mocks(self) -> list[AsyncMock]:
        return [self.list_cars, self.nearby_stations, self.charger_availability, self.booking_slots, self.driving_route]

    def calls(self) -> int:
        return sum(m.await_count for m in self.mocks())
