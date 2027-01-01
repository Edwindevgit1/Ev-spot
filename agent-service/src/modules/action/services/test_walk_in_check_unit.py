import copy
from datetime import UTC, datetime

import pytest

from src.modules.action.rules.walk_in_params import parse_walk_in_params
from src.modules.action.services.walk_in_check import check_walk_in
from src.modules.evspot.errors import EvSpotApiError
from src.shared.errors.app_error import AppError
from src.test.fakes import CAR, CAR_ID, S1, S2, S3, AsyncMock, availability_for, driver_session

DRIVER = driver_session()
NOW = datetime(2026, 12, 11, 10, tzinfo=UTC)
ACTIVE = {"id": "64b0000000000000000000a1", "active": True, "status": "accepted", "stationId": S1}


def params(station_id=S3):
    return parse_walk_in_params({"stationId": station_id, "carId": CAR_ID})[0]


class Reads:
    def __init__(self, **over):
        self.list_cars = over.get("list_cars") or AsyncMock(return_value=[CAR])
        self.charger_availability = over.get("charger_availability") or AsyncMock(side_effect=lambda _c, ids, *_: availability_for(ids))
        self.list_walk_ins = over.get("list_walk_ins") or AsyncMock(return_value=[])


async def check(reads=None, station_id=S3, request_id="r"):
    return await check_walk_in(reads or Reads(), DRIVER, params(station_id), request_id, NOW)


async def test_reads_as_the_driver_with_the_request_id():
    r = Reads()
    await check(r, request_id="rid-12345678")
    assert r.list_cars.await_args.args == (DRIVER.credentials, "rid-12345678")
    assert r.list_walk_ins.await_args.args[0] is DRIVER.credentials
    assert r.charger_availability.await_args.args == (DRIVER.credentials, [S3], CAR_ID, "rid-12345678")


async def test_returns_only_what_ev_spot_said():
    d = await check()
    assert sorted(d) == ["carConnectorType", "carLabel", "chargers", "checkedAt", "compatibleChargers", "ownerReportedStatus", "stationName", "tariffPaisePerKwh"]
    assert (d["stationName"], d["tariffPaisePerKwh"], d["carLabel"], d["carConnectorType"]) == ("Fort Kochi Fast", 1800, "Nexon · KL-07-AB-1", "CCS2")
    assert all(set(c) <= {"connectorType", "powerKw", "current", "recordedOccupancy"} for c in d["compatibleChargers"])


def reported(status):
    return Reads(charger_availability=AsyncMock(side_effect=lambda _c, ids, *_: {**availability_for(ids), "stations": [{**s, "ownerReportedStatus": status} for s in availability_for(ids)["stations"]]}))


@pytest.mark.parametrize("status", ["busy", "offline"])
async def test_a_station_reported_busy_or_offline_is_refused(status):
    with pytest.raises(AppError) as e:
        await check(reported(status))
    assert e.value.status_code == 409


async def test_counts_only_chargers_that_fit():
    d = await check(reported("available"), station_id=S2)
    assert d["chargers"] == {"total": 2, "recordedFree": 2, "compatible": 1, "recordedFreeCompatible": 1}
    assert len(d["compatibleChargers"]) == 1


async def test_takes_ev_spots_read_time_or_the_proposals():
    assert (await check())["checkedAt"] == datetime(2026, 12, 10, 5, tzinfo=UTC)
    bad = Reads(charger_availability=AsyncMock(side_effect=lambda _c, ids, *_: {**availability_for(ids), "checkedAt": "not a time"}))
    assert (await check(bad))["checkedAt"] == NOW


@pytest.mark.parametrize("cars", [[], [{**CAR, "id": "64b0000000000000000000c9"}], [{k: v for k, v in CAR.items() if k != "batteryKwh"}]])
async def test_an_unusable_car_is_refused_before_the_station_is_read(cars):
    r = Reads(list_cars=AsyncMock(return_value=cars))
    with pytest.raises(AppError) as e:
        await check(r)
    assert (e.value.status_code, e.value.code) == (404, "NOT_FOUND")
    assert r.charger_availability.await_count == r.list_walk_ins.await_count == 0


async def test_a_walk_in_in_progress():
    active = Reads(list_walk_ins=AsyncMock(return_value=[ACTIVE]))
    with pytest.raises(AppError) as e:
        await check(active)
    assert (e.value.status_code, e.value.code) == (409, "ALREADY_ACTIVE")
    # An unusable station is reported as such even for a driver who also has a walk-in.
    with pytest.raises(AppError) as e:
        await check(active, "64b0000000000000000000ff")
    assert e.value.status_code == 404
    done = copy.deepcopy(ACTIVE) | {"active": False, "status": "completed"}
    assert await check(Reads(list_walk_ins=AsyncMock(return_value=[done])))


@pytest.mark.parametrize("name", ["list_cars", "list_walk_ins"])
async def test_ev_spots_errors_pass_through(name):
    error = EvSpotApiError(401, "UNAUTHENTICATED", "Please sign in.")
    with pytest.raises(EvSpotApiError) as e:
        await check(Reads(**{name: AsyncMock(side_effect=error)}))
    assert e.value is error
