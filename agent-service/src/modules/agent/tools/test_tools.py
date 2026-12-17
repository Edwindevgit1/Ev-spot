"""
The tools over real HTTP: the real EV Spot client and API against a stub EV Spot server. Checks what goes over the wire:
only the driver's access cookie, their session header and the agent key.
"""

import pytest

from src.modules.agent.tools.index import create_driver_tools
from src.modules.agent.tools.types import ToolContext
from src.modules.auth.session.driver_session import DriverSession
from src.modules.auth.session.upstream_credentials import UpstreamCredentials
from src.modules.evspot.evspot_api import EvSpotApi
from src.modules.evspot.evspot_client import EvSpotClient
from src.test.fakes import CAR_ID, S1, S2, Log
from src.test.stub_server import DRIVER_ID, REFRESH, TOKEN, StubReply, StubServer

KEY = "integration-agent-key-integration-agent-key"
REFUSED = StubReply(400, {"success": False, "message": "This charger does not fit your car.", "code": "VALIDATION"})


def ok(data):
    return StubReply(200, {"success": True, "message": "ok", "data": data})


def hubs(build):
    return [build(i, sid) for i, sid in enumerate((S1, S2))]


ROUTES = {
    "/cars": ok({"cars": [{"id": CAR_ID, "nickname": "Nexon", "batteryKwh": 40, "connectorType": "CCS2"}]}),
    f"/cars/{CAR_ID}/nearby-stations": ok(
        {
            "limit": 20,
            "truncated": False,
            "stations": hubs(
                lambda i, sid: {
                    "station": {
                        "id": sid,
                        "code": f"EVS-00000{i + 1}",
                        "name": f"Hub {i + 1}",
                        "address": "Kochi",
                        "latitude": 9.98,
                        "longitude": 76.28,
                        "connectors": [{"type": "CCS2", "powerKw": 50}],
                        "tariffPaisePerKwh": 1500 - i * 300,
                        "status": "available",
                    },
                    "distanceKm": 1 + i,
                    "connectorPowerKw": 50,
                }
            ),
        }
    ),
    "/map/stations/availability": ok(
        {
            "checkedAt": "2026-12-20T05:00:00.000Z",
            "physicalAvailability": "not_verified",
            "notice": "EV Spot has no live charger telemetry.",
            "stations": hubs(
                lambda i, sid: {
                    "stationId": sid,
                    "name": f"Hub {i + 1}",
                    "tariffPaisePerKwh": 1500 - i * 300,
                    "ownerReportedStatus": "available",
                    "chargers": [
                        {
                            "chargerIndex": 0,
                            "chargerId": f"EVS-00000{i + 1}-C1",
                            "connectorType": "CCS2",
                            "powerKw": 50,
                            "current": "DC",
                            "compatibleWithCar": True,
                            "recordedOccupancy": "in_use" if i == 0 else "free",
                        }
                    ],
                    "summary": {"chargers": 1, "recordedFree": i, "compatible": 1, "recordedFreeCompatible": i},
                }
            ),
            "unavailableStationIds": [],
        }
    ),
    "/map/route": ok({"path": [], "distanceMeters": 3200, "durationSeconds": 540}),
    "/bookings/slots": ok({"stationId": S2, "date": "2026-12-24", "timeZone": "Asia/Kolkata", "slotMinutes": 60, "checkedAt": "x", "chargers": []}),
}


@pytest.fixture
def evspot():
    routes = dict(ROUTES)
    server = StubServer(lambda r: routes.get(r.path.split("?")[0]) or StubReply(404, {"success": False, "message": "Not found.", "code": "NOT_FOUND"}))
    server.routes = routes
    yield server
    server.close()


async def execute(url, tool, args, timeout_ms=2000):
    tools = create_driver_tools(EvSpotApi(EvSpotClient(url, timeout_ms, KEY)), Log())
    driver = DriverSession(DRIVER_ID, "user", "Asha", UpstreamCredentials(DRIVER_ID, TOKEN))
    ctx = ToolContext(driver=driver, selected_car_id=CAR_ID, location={"lat": 9.98, "lng": 76.28}, request_id="trace-tools-0001")
    return await tools.execute(tool, args, ctx)


async def test_find_carries_only_the_access_cookie_and_the_agent_key(evspot):
    r = await execute(evspot.url, "find_compatible_stations", {"sortBy": "nearest", "onlyLikelyAvailable": True})
    assert r["ok"], r
    assert [(s["stationId"], s["likelyAvailable"], s["drivingRoute"]) for s in r["data"]["stations"]] == [(S2, True, {"distanceKm": 3.2, "durationMinutes": 9})]
    assert [q.path.split("?")[0] for q in evspot.requests] == ["/cars", f"/cars/{CAR_ID}/nearby-stations", "/map/stations/availability", "/map/route"]
    for q in evspot.requests:
        assert q.method == "GET"
        assert q.headers["cookie"] == f"ev_{DRIVER_ID}_access={TOKEN}" and REFRESH not in q.headers["cookie"]
        assert (q.headers["x-session-role"], q.headers["x-evspot-agent-key"], q.headers["x-request-id"]) == (DRIVER_ID, KEY, "trace-tools-0001")
    assert evspot.requests[2].path == f"/map/stations/availability?ids={S1}%2C{S2}&carId={CAR_ID}"


async def test_slots_are_two_reads_and_no_write(evspot):
    assert (await execute(evspot.url, "get_booking_slots", {"stationId": S2, "date": "2026-12-24", "chargerIndex": 0}))["ok"]
    assert [(q.method, q.path) for q in evspot.requests] == [("GET", "/cars"), ("GET", f"/bookings/slots?stationId={S2}&carId={CAR_ID}&date=2026-12-24&chargerIndex=0")]


async def test_invalid_arguments_never_reach_the_server(evspot):
    r = await execute(evspot.url, "get_booking_slots", {"stationId": "../../admin", "date": "2026-12-24"})
    assert r["error"]["code"] == "INVALID_ARGUMENTS" and evspot.requests == []


async def test_the_servers_refusal_keeps_its_message(evspot):
    evspot.routes["/bookings/slots"] = REFUSED
    r = await execute(evspot.url, "get_booking_slots", {"stationId": S2, "date": "2026-12-24", "chargerIndex": 1})
    assert (r["error"]["code"], r["error"]["message"]) == ("REJECTED_BY_EVSPOT", "This charger does not fit your car.")


async def test_an_expired_session(evspot):
    evspot.routes["/cars"] = StubReply(401, {"success": False, "message": "Please sign in.", "code": "UNAUTHENTICATED"})
    assert (await execute(evspot.url, "get_selected_vehicle", {}))["error"]["code"] == "SESSION_EXPIRED"


async def test_an_unreachable_server_is_reported():
    assert (await execute("http://127.0.0.1:9", "find_compatible_stations", {}, 500))["error"]["code"] == "EVSPOT_UNAVAILABLE"
