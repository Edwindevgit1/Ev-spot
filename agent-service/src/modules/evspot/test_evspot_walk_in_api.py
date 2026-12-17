"""The walk-in calls (list, create) over real HTTP against a stub EV Spot server. No database."""

import json

import httpx
import pytest

from src.modules.evspot.errors import EvSpotApiError, EvSpotUnavailableError
from src.modules.evspot.evspot_api import WALK_IN_CREATE_TIMEOUT_MS, EvSpotApi
from src.modules.evspot.evspot_client import EvSpotClient
from src.test.evspot_mock import AGENT_KEY, CREDS, api_answering, envelope
from src.test.stub_server import DRIVER_ID, TOKEN, StubReply, StubServer

STATION = "64b0000000000000000000d1"
CAR = "64b0000000000000000000c1"
KEY = "7c3d2e1f-0a9b-4c8d-9e7f-6a5b4c3d2e1f"
REQUEST = {"stationId": STATION, "carId": CAR, "clientRequestId": KEY}


def ok(data, status=200):
    return StubReply(status, {"success": True, "message": "ok", "data": data})


def fail(status, code, message):
    return StubReply(status, {"success": False, "message": message, "code": code})


def walk_in(**over):
    """The EV Spot server's driver-facing walk-in. A value of None leaves the field out."""
    dto = {
        "id": "64b0000000000000000000a1",
        "clientRequestId": KEY,
        "active": True,
        "status": "requested",
        "stationId": STATION,
        "stationName": "Marine Drive Hub",
        "stationCode": "EVS-000900",
        "carLabel": "Nexon · KL-07-AB-1",
        "tariffPaisePerKwh": 1200,
        "requestedAt": "2026-12-11T06:00:00.000Z",
        **over,
    }
    return {k: v for k, v in dto.items() if v is not None}


@pytest.fixture
async def world():
    stub = StubServer()
    client = EvSpotClient(stub.url, 300, AGENT_KEY)
    yield stub, EvSpotApi(client)
    await client.close()
    stub.close()


async def test_create_posts_only_station_car_and_key_as_the_driver(world):
    stub, api = world
    stub.handle = lambda _: ok({"walkIn": walk_in(), "replayed": False}, 201)
    res = await api.create_walk_in(CREDS, {**REQUEST, "userId": "someone-else", "driverId": DRIVER_ID, "feePaise": 0}, "rid-12345678")
    assert res["replayed"] is False
    assert (res["walkIn"]["id"], res["walkIn"]["status"], res["walkIn"]["clientRequestId"]) == ("64b0000000000000000000a1", "requested", KEY)
    r = stub.requests[0]
    assert (r.method, r.path) == ("POST", "/walk-ins")
    assert json.loads(r.body) == REQUEST
    assert r.headers["cookie"] == f"ev_{DRIVER_ID}_access={TOKEN}" and r.headers["x-evspot-agent-key"] == AGENT_KEY
    assert r.headers["x-request-id"] == "rid-12345678" and TOKEN not in r.body


async def test_a_retry_sends_the_same_key_and_returns_the_replay(world):
    stub, api = world
    stub.handle = lambda _: ok({"walkIn": walk_in(status="accepted"), "replayed": True})
    first = await api.create_walk_in(CREDS, REQUEST)
    await api.create_walk_in(CREDS, REQUEST)
    assert first["replayed"] is True and first["walkIn"]["status"] == "accepted"
    assert [json.loads(r.body)["clientRequestId"] for r in stub.requests] == [KEY, KEY]


@pytest.mark.parametrize(
    ("status", "code", "message"),
    [
        (409, "ALREADY_ACTIVE", "You already have a walk-in in progress. Finish or cancel it first."),
        (409, "IDEMPOTENCY_KEY_REUSED", "That request ID was already used for a different walk-in request. Start a new request."),
        (404, "NOT_FOUND", "Charging station not found."),
        (400, "VALIDATION", "This station has no charger for your car's connector."),
        (401, "UNAUTHENTICATED", "Please sign in."),
        (403, "ACCOUNT_BLOCKED", "Your account is blocked."),
        (429, "RATE_LIMITED", "Too many requests."),
    ],
)
async def test_create_keeps_the_servers_refusal(world, status, code, message):
    stub, api = world
    stub.handle = lambda _: fail(status, code, message)
    with pytest.raises(EvSpotApiError) as error:
        await api.create_walk_in(CREDS, REQUEST)
    assert (error.value.status, error.value.code, str(error.value)) == (status, code, message)


@pytest.mark.parametrize("status", [500, 502, 503])
async def test_create_5xx_is_unknown_and_never_retried(world, status):
    stub, api = world
    stub.handle = lambda _: StubReply(status, {"success": False, "message": "boom"})
    with pytest.raises(EvSpotUnavailableError) as error:
        await api.create_walk_in(CREDS, REQUEST)
    assert (error.value.reason, error.value.status, len(stub.requests)) == ("server_error", status, 1)


@pytest.mark.parametrize(
    "reply",
    [
        StubReply(200, raw="<html>gateway</html>"),
        StubReply(201, raw=""),
        StubReply(201, {"success": True, "message": "ok"}),
        ok({"walkIn": walk_in()}, 201),
        ok({"walkIn": walk_in(id=None), "replayed": False}, 201),
        ok({"walkIn": walk_in(id="abc"), "replayed": False}, 201),
        ok({"walkIn": walk_in(status="booked"), "replayed": False}, 201),
        ok({"walkIn": walk_in(clientRequestId="another-key-0000000000"), "replayed": True}),
        ok({"walkIn": walk_in(clientRequestId=None), "replayed": False}, 201),
    ],
)
async def test_never_reports_success_for_a_wrong_answer(world, reply):
    stub, api = world
    stub.handle = lambda _: reply
    with pytest.raises(EvSpotUnavailableError):
        await api.create_walk_in(CREDS, REQUEST)


async def test_refuses_bad_ids_and_keys_before_sending(world):
    stub, api = world
    for bad in ({"stationId": "../admin"}, {"carId": f"{CAR}&x=1"}):
        with pytest.raises(ValueError, match="Not an EV Spot id"):
            await api.create_walk_in(CREDS, {**REQUEST, **bad})
    for key in ("short", "has spaces in it at all", "x" * 65, ""):
        with pytest.raises(ValueError, match="Not a walk-in request key"):
            await api.create_walk_in(CREDS, {**REQUEST, "clientRequestId": key})
    assert stub.requests == []


async def test_lists_the_drivers_walk_ins(world):
    stub, api = world
    stub.handle = lambda _: ok({"walkIns": [walk_in(energyKwh=24, chargerId="EVS-000900-C1"), walk_in(id="64b0000000000000000000a2", clientRequestId=None, status="completed", active=False)]})
    listed = await api.list_walk_ins(CREDS)
    assert [(w["id"], w.get("clientRequestId"), w["status"]) for w in listed] == [("64b0000000000000000000a1", KEY, "requested"), ("64b0000000000000000000a2", None, "completed")]
    assert "energyKwh" not in listed[0]
    r = stub.requests[0]
    assert (r.method, r.path, r.headers["x-session-role"]) == ("GET", "/walk-ins", DRIVER_ID)


async def test_list_refuses_an_unknown_status_and_passes_401_through(world):
    stub, api = world
    stub.handle = lambda _: ok({"walkIns": [walk_in(status="booked")]})
    with pytest.raises(EvSpotUnavailableError):
        await api.list_walk_ins(CREDS)
    stub.handle = lambda _: fail(401, "UNAUTHENTICATED", "Please sign in.")
    with pytest.raises(EvSpotApiError) as error:
        await api.list_walk_ins(CREDS)
    assert error.value.status == 401


async def test_the_walk_in_write_has_its_own_longer_timeout():
    api, sent = api_answering(lambda r: envelope({"walkIns": []}))
    await api.list_walk_ins(CREDS)
    with pytest.raises(EvSpotUnavailableError):
        await api.create_walk_in(CREDS, REQUEST)
    assert [r.extensions["timeout"]["read"] for r in sent] == [1.0, WALK_IN_CREATE_TIMEOUT_MS / 1000]
    with pytest.raises(EvSpotUnavailableError) as error:
        await api_answering(httpx.ReadTimeout("t"))[0].create_walk_in(CREDS, REQUEST)
    assert error.value.reason == "timeout"
