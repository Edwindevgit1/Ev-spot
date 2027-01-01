"""
The EV Spot endpoints the agent uses, with each answer checked against the shape the server documents. These answers are
the only source of vehicle, station, price, distance, availability and slot facts the agent ever uses. Answers are
returned as dicts holding only the documented fields.

The three interfaces are separate on purpose (see shared/config/dependencies.py): the model's tools are handed the reads
only, so nothing the model can reach is able to create a booking or open a walk-in.
"""

from typing import Annotated, Any, Literal

from pydantic import Field, ValidationError, WrapValidator

from src.shared.constants.routes import EVSPOT_ROUTES
from src.shared.middlewares.validate_middleware import Int, Lenient
from src.shared.utils.js import num, rx

from .errors import EvSpotUnavailableError

# An optional field below is written `name: type = None`: it may be left out, but an explicit null is refused.


def _or_nothing(value: Any, handler: Any) -> Any:
    """A missing or malformed block becomes absent rather than failing the response."""
    try:
        return handler(value)
    except ValidationError:
        return None


class _Connector(Lenient):
    type: str
    powerKw: float = None  # type: ignore[assignment]


class _Vehicle(Lenient):
    id: str
    nickname: str
    registrationNumber: str = None  # type: ignore[assignment]
    batteryKwh: float = None  # type: ignore[assignment]
    connectorType: str


class _Cars(Lenient):
    cars: list[_Vehicle]


class _MapStation(Lenient):
    id: str
    name: str


# Every station drivers can see: the whole world as one box.
_EVERYWHERE = "-180,-90,180,90"


class _NearbyStationInfo(Lenient):
    id: str
    code: str = None  # type: ignore[assignment]
    name: str
    address: str
    latitude: float
    longitude: float
    connectors: list[_Connector]
    tariffPaisePerKwh: float
    status: str


class _Nearby(Lenient):
    station: _NearbyStationInfo
    distanceKm: float
    connectorPowerKw: float = None  # type: ignore[assignment]


class _NearbyResult(Lenient):
    limit: Int = Field(gt=0)
    truncated: bool
    stations: list[_Nearby]


class _Favorites(Lenient):
    stationIds: list[str]
    stations: list[_NearbyStationInfo]


class _Charger(Lenient):
    chargerIndex: Int
    chargerId: str
    connectorType: str
    powerKw: float = None  # type: ignore[assignment]
    current: Literal["AC", "DC"]
    compatibleWithCar: bool = None  # type: ignore[assignment]
    recordedOccupancy: Literal["free", "in_use", "reserved"]
    occupancyReason: Literal["walk_in_session", "booking_in_progress", "booking_slot_now"] = None  # type: ignore[assignment]


class _Summary(Lenient):
    chargers: float
    recordedFree: float
    compatible: float = None  # type: ignore[assignment]
    recordedFreeCompatible: float = None  # type: ignore[assignment]


class _StationAvailability(Lenient):
    stationId: str
    stationCode: str = None  # type: ignore[assignment]
    name: str
    tariffPaisePerKwh: float
    ownerReportedStatus: Literal["available", "busy", "offline"]
    chargers: list[_Charger]
    summary: _Summary


class _Availability(Lenient):
    checkedAt: str
    physicalAvailability: Literal["not_verified"]
    notice: str
    stations: list[_StationAvailability]
    unavailableStationIds: list[str]


class _Slot(Lenient):
    startsAt: str
    endsAt: str


class _Excluded(Lenient):
    past: float
    beyondWindow: float
    booked: float
    driverBusy: float


class _SlotCharger(Lenient):
    chargerIndex: Int
    chargerId: str
    connectorType: str
    powerKw: float = None  # type: ignore[assignment]
    current: Literal["AC", "DC"]
    slots: list[_Slot]
    bookedSlots: list[_Slot] = None  # type: ignore[assignment]
    excluded: _Excluded


class _SlotList(Lenient):
    stationId: str
    date: str
    timeZone: str
    slotMinutes: float
    checkedAt: str
    chargers: list[_SlotCharger]


class _Quote(Lenient):
    batteryKwh: float
    socCurrent: float
    socTarget: float
    energyKwh: float
    tariffPaisePerKwh: float
    estimatedCostPaise: float
    estimatedMinutes: float = None  # type: ignore[assignment]
    bookingFeePaise: float
    amountPaise: float
    chargerIndex: Int
    chargerId: str


class _Wallet(Lenient):
    balancePaise: float


# Payment and charging status of a session. Read-only: the agent repeats what EV Spot says. Both blocks are tolerant: an
# unknown status, state or source is kept as the string sent. The session's own `status` stays strict on purpose.
class _Payment(Lenient):
    status: str
    amountDuePaise: float
    amountPaidPaise: float
    amountWrittenOffPaise: float = None  # type: ignore[assignment]
    revision: float
    amountBasis: str


class _Estimate(Lenient):
    startSocPercent: float = None  # type: ignore[assignment]
    targetSocPercent: float = None  # type: ignore[assignment]
    energyKwh: float
    source: str


class _Delivered(Lenient):
    energyKwh: float
    source: str


class _Charging(Lenient):
    state: str
    startedAt: str = None  # type: ignore[assignment]
    finishedAt: str = None  # type: ignore[assignment]
    estimate: Annotated[_Estimate, WrapValidator(_or_nothing)] = None  # type: ignore[assignment]
    delivered: Annotated[_Delivered, WrapValidator(_or_nothing)] = None  # type: ignore[assignment]


BOOKING_STATUSES = ("pending", "confirmed", "ongoing", "awaiting_payment", "completed", "cancelled", "rejected", "written_off")
WALK_IN_STATUSES = ("requested", "accepted", "charging", "awaiting_payment", "completed", "rejected", "cancelled", "written_off")


class _Booking(Lenient):
    id: str
    reference: str
    clientRequestId: str = None  # type: ignore[assignment]
    stationId: str
    stationName: str
    chargerId: str = None  # type: ignore[assignment]
    startsAt: str
    endsAt: str
    bookedAt: str
    socCurrent: float = None  # type: ignore[assignment]
    socTarget: float = None  # type: ignore[assignment]
    energyKwh: float
    tariffPaisePerKwh: float
    bookingFeePaise: float
    estimatedCostPaise: float
    amountPaise: float
    refundedPaise: float
    paymentStatus: Literal["paid", "partially_refunded", "refunded"]
    status: Literal["pending", "confirmed", "ongoing", "awaiting_payment", "completed", "cancelled", "rejected", "written_off"]
    statusNote: str = None  # type: ignore[assignment]
    payment: Annotated[_Payment, WrapValidator(_or_nothing)] = None  # type: ignore[assignment]
    charging: Annotated[_Charging, WrapValidator(_or_nothing)] = None  # type: ignore[assignment]


class _Bookings(Lenient):
    bookings: list[_Booking]


class _Created(Lenient):
    booking: _Booking
    replayed: bool


class _Close(Lenient):
    outcome: Literal["closed", "created", "in_progress", "unprovable"]
    booking: _Booking = None  # type: ignore[assignment]


class _WalkIn(Lenient):
    id: str = Field(pattern=r"^[a-fA-F0-9]{24}$")
    clientRequestId: str = None  # type: ignore[assignment]
    active: bool
    status: Literal["requested", "accepted", "charging", "awaiting_payment", "completed", "rejected", "cancelled", "written_off"]
    stationId: str
    stationName: str
    carLabel: str
    chargerId: str = None  # type: ignore[assignment]
    tariffPaisePerKwh: float
    statusNote: str = None  # type: ignore[assignment]
    requestedAt: str
    payment: Annotated[_Payment, WrapValidator(_or_nothing)] = None  # type: ignore[assignment]
    charging: Annotated[_Charging, WrapValidator(_or_nothing)] = None  # type: ignore[assignment]


class _WalkIns(Lenient):
    walkIns: list[_WalkIn]


class _CreatedWalkIn(Lenient):
    walkIn: _WalkIn
    replayed: bool


class _Route(Lenient):
    distanceMeters: float
    durationSeconds: float


# The longest a booking or walk-in creation may take. More than an ordinary read.
BOOKING_CREATE_TIMEOUT_MS = 15_000
WALK_IN_CREATE_TIMEOUT_MS = 15_000

_REQUEST_KEY = rx(r"^[A-Za-z0-9-]{16,64}$", "")
_OBJECT_ID = rx(r"^[a-f0-9]{24}$")


def _assert_id(value: str) -> str:
    if not _OBJECT_ID.search(value):
        raise ValueError(f"Not an EV Spot id: {value}")
    return value


def _as_json(value: Any) -> Any:
    """
    Drops the blocks that were refused (None): they are absent, not null. A whole number is an integer again (JSON has one
    number type), so it is written and stored as it was sent: "5", not "5.0".
    """
    if isinstance(value, dict):
        return {k: _as_json(v) for k, v in value.items() if v is not None}
    if isinstance(value, list):
        return [_as_json(v) for v in value]
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return value


def _parse(model: type[Lenient], data: Any) -> dict[str, Any]:
    """The answer must have the documented shape; anything else is treated as the server being unavailable."""
    try:
        parsed = model.model_validate(data)
    except ValidationError:
        raise EvSpotUnavailableError("bad_response") from None
    return _as_json(parsed.model_dump(exclude_unset=True))


class EvSpotApi:
    def __init__(self, client: Any):
        self._client = client

    async def _get(self, model: type[Lenient], path: str, creds: Any, query: dict[str, Any], request_id: str | None) -> dict[str, Any]:
        return _parse(model, await self._client.request(path, query=query, credentials=creds, request_id=request_id))

    # ---------- reads ----------

    async def list_cars(self, creds: Any, request_id: str | None = None) -> list[dict[str, Any]]:
        return (await self._get(_Cars, EVSPOT_ROUTES.CARS, creds, {}, request_id))["cars"]

    async def map_stations(self, creds: Any, request_id: str | None = None) -> list[dict[str, Any]]:
        data = await self._client.request(EVSPOT_ROUTES.STATIONS, query={"bbox": _EVERYWHERE}, credentials=creds, request_id=request_id)
        if not isinstance(data, list):
            raise EvSpotUnavailableError("bad_response")
        return [_parse(_MapStation, s) for s in data]

    async def nearby_stations(self, creds: Any, car_id: str, at: dict[str, float], request_id: str | None = None) -> dict[str, Any]:
        return await self._get(_NearbyResult, EVSPOT_ROUTES.nearby_stations(_assert_id(car_id)), creds, {"lat": at["lat"], "lng": at["lng"]}, request_id)

    async def favorite_stations(self, creds: Any, request_id: str | None = None) -> dict[str, Any]:
        """The driver's saved stations: every saved id, and those that can be booked now, newest first."""
        return await self._get(_Favorites, EVSPOT_ROUTES.FAVORITES, creds, {}, request_id)

    async def charger_availability(self, creds: Any, station_ids: list[str], car_id: str | None = None, request_id: str | None = None) -> dict[str, Any]:
        query = {"ids": ",".join(map(_assert_id, station_ids)), "carId": _assert_id(car_id) if car_id else None}
        return await self._get(_Availability, EVSPOT_ROUTES.CHARGER_AVAILABILITY, creds, query, request_id)

    async def booking_slots(self, creds: Any, q: dict[str, Any], request_id: str | None = None) -> dict[str, Any]:
        query = {"stationId": _assert_id(q["stationId"]), "carId": _assert_id(q["carId"]), "date": q["date"], "chargerIndex": q.get("chargerIndex")}
        return await self._get(_SlotList, EVSPOT_ROUTES.BOOKING_SLOTS, creds, query, request_id)

    async def driving_route(self, creds: Any, start: dict[str, float], end: dict[str, float], request_id: str | None = None) -> dict[str, Any]:
        query = {"from": f"{num(start['lat'])},{num(start['lng'])}", "to": f"{num(end['lat'])},{num(end['lng'])}", "mode": "driving"}
        return await self._get(_Route, EVSPOT_ROUTES.ROUTE, creds, query, request_id)

    # ---------- booking: quote, wallet balance, bookings, and the one write ----------

    async def booking_quote(self, creds: Any, q: dict[str, Any], request_id: str | None = None) -> dict[str, Any]:
        query = {
            "stationId": _assert_id(q["stationId"]),
            "carId": _assert_id(q["carId"]),
            "socCurrent": q["socCurrent"],
            "socTarget": q["socTarget"],
            "chargerIndex": q.get("chargerIndex"),
        }
        return await self._get(_Quote, EVSPOT_ROUTES.BOOKING_QUOTE, creds, query, request_id)

    async def wallet_balance(self, creds: Any, request_id: str | None = None) -> dict[str, Any]:
        return await self._get(_Wallet, EVSPOT_ROUTES.WALLET, creds, {}, request_id)

    async def list_bookings(self, creds: Any, request_id: str | None = None) -> list[dict[str, Any]]:
        return (await self._get(_Bookings, EVSPOT_ROUTES.BOOKINGS, creds, {}, request_id))["bookings"]

    async def create_booking(self, creds: Any, req: dict[str, Any], request_id: str | None = None) -> dict[str, Any]:
        """
        Places a booking as the driver. Never retried here. A 2xx in another shape is not a booking we can report: it is
        unavailable (outcome unknown), never success.
        """
        body = {**req, "stationId": _assert_id(req["stationId"]), "carId": _assert_id(req["carId"])}
        data = await self._client.request(EVSPOT_ROUTES.BOOKINGS, method="POST", body=body, credentials=creds, timeout_ms=BOOKING_CREATE_TIMEOUT_MS, request_id=request_id)
        return _parse(_Created, data)

    async def close_booking_request(self, creds: Any, client_request_id: str, request_id: str | None = None) -> dict[str, Any]:
        """Asks EV Spot to settle a request key for good, if it can prove no booking exists under it. Never creates one."""
        if not _REQUEST_KEY.search(client_request_id):
            raise ValueError("Not a booking request key")
        data = await self._client.request(EVSPOT_ROUTES.booking_request_close(client_request_id), method="POST", body={}, credentials=creds, request_id=request_id)
        return _parse(_Close, data)

    # ---------- walk-ins ----------

    async def list_walk_ins(self, creds: Any, request_id: str | None = None) -> list[dict[str, Any]]:
        return (await self._get(_WalkIns, EVSPOT_ROUTES.WALK_INS, creds, {}, request_id))["walkIns"]

    async def create_walk_in(self, creds: Any, req: dict[str, str], request_id: str | None = None) -> dict[str, Any]:
        """Opens a walk-in as the driver. Never retried here. A replay returns the walk-in made earlier with that key."""
        if not _REQUEST_KEY.search(req["clientRequestId"]):
            raise ValueError("Not a walk-in request key")
        # Exactly these three fields go out, whatever else the caller's object holds.
        body = {"stationId": _assert_id(req["stationId"]), "carId": _assert_id(req["carId"]), "clientRequestId": req["clientRequestId"]}
        data = await self._client.request(EVSPOT_ROUTES.WALK_INS, method="POST", body=body, credentials=creds, timeout_ms=WALK_IN_CREATE_TIMEOUT_MS, request_id=request_id)
        parsed = _parse(_CreatedWalkIn, data)
        if parsed["walkIn"].get("clientRequestId") != req["clientRequestId"]:
            raise EvSpotUnavailableError("bad_response")
        return parsed
