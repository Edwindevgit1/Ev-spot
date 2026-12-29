"""The endpoints and shapes the tools rely on, the booking write's failures, and what never leaks."""

import json
import traceback

import httpx
import pytest

from src.modules.evspot.errors import EvSpotApiError, EvSpotUnavailableError
from src.modules.evspot.evspot_api import BOOKING_CREATE_TIMEOUT_MS
from src.test.evspot_mock import AGENT_KEY, CREDS, api_answering, api_returning, envelope
from src.test.stub_server import DRIVER_ID, TOKEN

CAR = "64b0000000000000000000c1"
S1 = "64b0000000000000000000d1"
REQUEST = {"stationId": S1, "carId": CAR, "startsAt": "2026-12-12T04:30:00.000Z", "socCurrent": 20, "socTarget": 80, "clientRequestId": "0b9c1d2e-3f40-4a5b-8c6d-7e8f90a1b2c3"}


async def test_lists_the_drivers_cars():
    car = {"id": CAR, "nickname": "Nexon", "connectorType": "CCS2", "batteryKwh": 40}
    api, sent = api_returning({"cars": [car]})
    assert await api.list_cars(CREDS) == [car]
    assert str(sent[0].url) == "http://evspot.test/cars"
    assert sent[0].headers["x-evspot-agent-key"] == AGENT_KEY and sent[0].headers["x-session-role"] == DRIVER_ID


async def test_asks_for_nearby_compatible_stations():
    api, sent = api_returning({"limit": 20, "truncated": True, "stations": []})
    assert await api.nearby_stations(CREDS, CAR, {"lat": 9.98, "lng": 76.28}) == {"limit": 20, "truncated": True, "stations": []}
    assert str(sent[0].url) == f"http://evspot.test/cars/{CAR}/nearby-stations?lat=9.98&lng=76.28"


async def test_asks_for_availability_of_several_stations():
    api, sent = api_returning({"checkedAt": "x", "physicalAvailability": "not_verified", "notice": "n", "stations": [], "unavailableStationIds": []})
    await api.charger_availability(CREDS, [S1, CAR], CAR)
    assert str(sent[0].url) == f"http://evspot.test/map/stations/availability?ids={S1}%2C{CAR}&carId={CAR}"


async def test_asks_for_one_days_slots():
    api, sent = api_returning({"stationId": S1, "date": "2026-12-24", "timeZone": "Asia/Kolkata", "slotMinutes": 60, "checkedAt": "x", "chargers": []})
    await api.booking_slots(CREDS, {"stationId": S1, "carId": CAR, "date": "2026-12-24", "chargerIndex": 2})
    assert str(sent[0].url) == f"http://evspot.test/bookings/slots?stationId={S1}&carId={CAR}&date=2026-12-24&chargerIndex=2"


async def test_keeps_only_a_routes_distance_and_time():
    api, sent = api_returning({"path": [[1, 2]], "distanceMeters": 1000, "durationSeconds": 120})
    assert await api.driving_route(CREDS, {"lat": 9.98, "lng": 76.28}, {"lat": 10.0, "lng": 76.3}) == {"distanceMeters": 1000, "durationSeconds": 120}
    assert str(sent[0].url) == "http://evspot.test/map/route?from=9.98%2C76.28&to=10%2C76.3&mode=driving"


async def test_an_answer_in_another_shape_is_unavailable_never_data():
    api, _ = api_returning({"checkedAt": "x", "physicalAvailability": "verified", "notice": "n", "stations": [], "unavailableStationIds": []})
    with pytest.raises(EvSpotUnavailableError):
        await api.charger_availability(CREDS, [S1])
    with pytest.raises(EvSpotUnavailableError):
        await api_returning({"cars": [{"id": CAR}]})[0].list_cars(CREDS)
    with pytest.raises(EvSpotUnavailableError):
        await api_returning({"stations": []})[0].nearby_stations(CREDS, CAR, {"lat": 1, "lng": 1})


async def test_refuses_ids_that_are_not_evspot_ids_before_calling():
    api, sent = api_returning({"stations": []})
    with pytest.raises(ValueError, match="Not an EV Spot id"):
        await api.nearby_stations(CREDS, "../admin", {"lat": 1, "lng": 1})
    with pytest.raises(ValueError, match="Not an EV Spot id"):
        await api.charger_availability(CREDS, [f"{S1}&carId=x"])
    assert sent == []


async def test_the_booking_write_has_its_own_longer_timeout():
    api, sent = api_answering(lambda r: envelope({"balancePaise": 1}))
    await api.wallet_balance(CREDS)
    with pytest.raises(EvSpotUnavailableError):
        await api.create_booking(CREDS, REQUEST)
    assert [r.extensions["timeout"]["read"] for r in sent] == [1.0, BOOKING_CREATE_TIMEOUT_MS / 1000]
    assert BOOKING_CREATE_TIMEOUT_MS > 1000


@pytest.mark.parametrize(("failure", "reason"), [(httpx.ReadTimeout("t"), "timeout"), (httpx.ConnectError("refused"), "network")])
async def test_a_lost_booking_call_is_unavailable_never_a_refusal(failure, reason):
    with pytest.raises(EvSpotUnavailableError) as error:
        await api_answering(failure)[0].create_booking(CREDS, REQUEST)
    assert error.value.reason == reason


@pytest.mark.parametrize(
    "answer",
    [
        httpx.Response(409, json={"success": False, "message": "no", "code": "X"}),
        httpx.Response(502, content=b"oops"),
        httpx.ConnectError("refused"),
        envelope({"nope": 1}, 201),
        envelope({"booking": {}, "replayed": False}, 201),
    ],
)
async def test_the_token_is_in_no_error_and_nothing_is_printed(answer, capsys, caplog):
    with pytest.raises((EvSpotApiError, EvSpotUnavailableError)) as error:
        await api_answering(answer)[0].create_booking(CREDS, REQUEST)
    e = error.value
    assert TOKEN not in "\n".join([str(e), repr(e), "".join(traceback.format_exception(e)), json.dumps(vars(e), default=str)])
    printed = capsys.readouterr()
    assert TOKEN not in printed.out + printed.err + caplog.text


async def test_every_station_on_the_map_is_read_by_name():
    api, sent = api_returning([{"id": "a", "name": "Station 3", "address": "Kochi"}])
    assert [s["name"] for s in await api.map_stations(CREDS)] == ["Station 3"]
    assert str(sent[0].url) == "http://evspot.test/map/stations?bbox=-180%2C-90%2C180%2C90"
