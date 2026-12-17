"""
The booking calls (quote, wallet, list, create) over real HTTP against a stub EV Spot server: the request that goes out,
the answers that are accepted, and every way the server can fail. No database.
"""

import json

import pytest

from src.modules.evspot.errors import EvSpotApiError, EvSpotUnavailableError
from src.modules.evspot.evspot_api import EvSpotApi
from src.modules.evspot.evspot_client import EvSpotClient
from src.test.evspot_mock import AGENT_KEY, CREDS
from src.test.stub_server import DRIVER_ID, TOKEN, StubReply, StubServer

STATION = "64b0000000000000000000d1"
CAR = "64b0000000000000000000c1"
KEY = "0b9c1d2e-3f40-4a5b-8c6d-7e8f90a1b2c3"


def ok(data, status=200):
    return StubReply(status, {"success": True, "message": "ok", "data": data})


def fail(status, code, message):
    return StubReply(status, {"success": False, "message": message, **({"code": code} if code else {})})


def booking_dto(**over):
    return {
        "id": "64b0000000000000000000b1",
        "reference": "BKG-000000B1",
        "stationId": STATION,
        "stationName": "Marine Drive Hub",
        "chargerId": "EVS-000900-C1",
        "chargerType": "DC",
        "carLabel": "Nexon",
        "startsAt": "2026-12-12T04:30:00.000Z",
        "endsAt": "2026-12-12T05:30:00.000Z",
        "bookedAt": "2026-12-10T10:00:00.000Z",
        "socCurrent": 20,
        "socTarget": 80,
        "energyKwh": 24,
        "tariffPaisePerKwh": 1200,
        "bookingFeePaise": 3000,
        "estimatedCostPaise": 28800,
        "amountPaise": 3000,
        "refundedPaise": 0,
        "paymentStatus": "paid",
        "status": "pending",
        "freeCancelUntil": "2026-12-12T01:30:00.000Z",
        **over,
    }


QUOTE = {
    "batteryKwh": 40,
    "socCurrent": 20,
    "socTarget": 80,
    "energyKwh": 24,
    "tariffPaisePerKwh": 1200,
    "estimatedCostPaise": 28800,
    "estimatedMinutes": 29,
    "bookingFeePaise": 3000,
    "amountPaise": 3000,
    "chargerIndex": 0,
    "chargerId": "EVS-000900-C1",
}
REQUEST = {"stationId": STATION, "carId": CAR, "startsAt": "2026-12-12T04:30:00.000Z", "socCurrent": 20, "socTarget": 80, "chargerIndex": 0, "clientRequestId": KEY}
QUOTE_QUERY = {"stationId": STATION, "carId": CAR, "socCurrent": 20, "socTarget": 80}


@pytest.fixture
async def world():
    stub = StubServer()
    client = EvSpotClient(stub.url, 300, AGENT_KEY)  # short, so the "too slow" cases do not wait
    yield stub, EvSpotApi(client)
    await client.close()
    stub.close()


async def test_quote_asks_as_the_driver_and_returns_the_checked_answer(world):
    stub, api = world
    stub.handle = lambda _: ok(QUOTE)
    assert await api.booking_quote(CREDS, {**QUOTE_QUERY, "chargerIndex": 0}) == QUOTE
    r = stub.requests[0]
    assert (r.method, r.path) == ("GET", f"/bookings/quote?stationId={STATION}&carId={CAR}&socCurrent=20&socTarget=80&chargerIndex=0")
    assert r.headers["cookie"] == f"ev_{DRIVER_ID}_access={TOKEN}"
    assert (r.headers["x-session-role"], r.headers["x-evspot-agent-key"]) == (DRIVER_ID, AGENT_KEY)


async def test_quote_passes_the_refusal_on(world):
    stub, api = world
    stub.handle = lambda _: fail(400, None, "That charger does not fit your car.")
    with pytest.raises(EvSpotApiError, match="That charger does not fit your car.") as error:
        await api.booking_quote(CREDS, QUOTE_QUERY)
    assert error.value.status == 400 and "chargerIndex" not in stub.requests[0].path


async def test_wallet_returns_only_the_balance(world):
    stub, api = world
    stub.handle = lambda _: ok({"balancePaise": 12000, "topUpEnabled": True, "totals": {}, "transactions": [], "refunds": []})
    assert await api.wallet_balance(CREDS) == {"balancePaise": 12000}
    assert stub.requests[0].path == "/wallet"


async def test_lists_bookings_ignoring_other_fields_and_refusing_unknown_statuses(world):
    stub, api = world
    stub.handle = lambda _: ok({"bookings": [booking_dto(), booking_dto(id="64b0000000000000000000b2", status="confirmed")]})
    listed = await api.list_bookings(CREDS)
    assert [(b["id"], b["status"]) for b in listed] == [("64b0000000000000000000b1", "pending"), ("64b0000000000000000000b2", "confirmed")]
    assert "carLabel" not in listed[0]
    stub.handle = lambda _: ok({"bookings": [booking_dto(status="teleported")]})
    with pytest.raises(EvSpotUnavailableError):
        await api.list_bookings(CREDS)


async def test_create_posts_exactly_the_request_as_the_driver(world):
    stub, api = world
    stub.handle = lambda _: ok({"booking": booking_dto(), "replayed": False}, 201)
    res = await api.create_booking(CREDS, REQUEST, "rid-12345678")
    assert res["replayed"] is False
    b = res["booking"]
    assert (b["id"], b["reference"], b["status"], b["bookingFeePaise"]) == ("64b0000000000000000000b1", "BKG-000000B1", "pending", 3000)
    r = stub.requests[0]
    assert (r.method, r.path) == ("POST", "/bookings")
    assert json.loads(r.body) == REQUEST
    assert r.headers["content-type"] == "application/json" and r.headers["x-request-id"] == "rid-12345678"
    assert r.headers["cookie"] == f"ev_{DRIVER_ID}_access={TOKEN}" and r.headers["x-evspot-agent-key"] == AGENT_KEY
    assert TOKEN not in r.body and TOKEN not in r.path


async def test_create_returns_a_replay(world):
    stub, api = world
    stub.handle = lambda _: ok({"booking": booking_dto(), "replayed": True})
    res = await api.create_booking(CREDS, REQUEST)
    assert res["replayed"] is True and res["booking"]["id"] == "64b0000000000000000000b1"


@pytest.mark.parametrize(
    ("status", "code", "message"),
    [
        (409, "SLOT_TAKEN", "That slot was just booked. Pick another time."),
        (409, "DRIVER_ALREADY_BOOKED", "You already have a charging slot at this time."),
        (409, "IDEMPOTENCY_KEY_REUSED", "That request ID was already used for a different booking."),
        (400, "INSUFFICIENT_BALANCE", "Not enough money in your wallet."),
        (400, "VALIDATION", "Pick a time from now on."),
        (401, "UNAUTHENTICATED", "Please sign in."),
        (404, "NOT_FOUND", "Charging station not found."),
        (403, "ACCOUNT_BLOCKED", "Your account is blocked."),
        (429, "RATE_LIMITED", "Too many requests."),
    ],
)
async def test_create_keeps_the_servers_refusal(world, status, code, message):
    stub, api = world
    stub.handle = lambda _: fail(status, code, message)
    with pytest.raises(EvSpotApiError) as error:
        await api.create_booking(CREDS, REQUEST)
    assert (error.value.status, error.value.code, str(error.value)) == (status, code, message)
    assert len(stub.requests) == 1


@pytest.mark.parametrize("status", [500, 502, 503])
async def test_create_5xx_is_unknown_and_never_retried(world, status):
    stub, api = world
    stub.handle = lambda _: StubReply(status, {"success": False, "message": "boom"})
    with pytest.raises(EvSpotUnavailableError) as error:
        await api.create_booking(CREDS, REQUEST)
    assert (error.value.reason, error.value.status) == ("server_error", status)
    assert len(stub.requests) == 1


async def test_a_late_answer_is_a_timeout(world):
    stub, api = world
    stub.handle = lambda _: StubReply(200, {"success": True, "message": "ok", "data": {}}, delay_ms=1000)
    with pytest.raises(EvSpotUnavailableError) as error:
        await api.booking_quote(CREDS, QUOTE_QUERY)
    assert error.value.reason == "timeout"


@pytest.mark.parametrize(
    "reply",
    [
        StubReply(200, raw="<html>gateway</html>"),
        StubReply(201, raw=""),
        StubReply(200, {"success": False, "message": "?"}),
        StubReply(201, {"success": True, "message": "ok"}),
        ok({"booking": booking_dto()}, 201),
        ok({"booking": booking_dto(), "replayed": "no"}, 201),
        ok({"booking": {k: v for k, v in booking_dto().items() if k != "id"}, "replayed": False}, 201),
        ok({"booking": booking_dto(bookingFeePaise="30"), "replayed": False}, 201),
    ],
)
async def test_never_reports_success_for_a_wrong_answer(world, reply):
    stub, api = world
    stub.handle = lambda _: reply
    with pytest.raises(EvSpotUnavailableError):
        await api.create_booking(CREDS, REQUEST)


async def test_refuses_bad_ids_before_sending(world):
    stub, api = world
    for bad in ({"stationId": "../admin"}, {"carId": f"{CAR}&x=1"}):
        with pytest.raises(ValueError, match="Not an EV Spot id"):
            await api.create_booking(CREDS, {**REQUEST, **bad})
    assert stub.requests == []


@pytest.mark.parametrize(
    ("call", "data"),
    [
        ("booking_quote", {k: v for k, v in QUOTE.items() if k != "bookingFeePaise"}),
        ("wallet_balance", {"transactions": []}),
        ("list_bookings", {"bookings": "none"}),
    ],
)
async def test_reads_in_the_wrong_shape_are_never_data(world, call, data):
    stub, api = world
    stub.handle = lambda _: ok(data)
    args = (CREDS, QUOTE_QUERY) if call == "booking_quote" else (CREDS,)
    with pytest.raises(EvSpotUnavailableError):
        await getattr(api, call)(*args)
