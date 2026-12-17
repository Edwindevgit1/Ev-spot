import re

import pytest
from pydantic import BaseModel

from src.modules.agent.tools.index import create_driver_tools
from src.modules.agent.tools.registry import ToolRegistry
from src.modules.agent.tools.types import AgentTool, ToolContext, ok
from src.modules.evspot.errors import EvSpotApiError, EvSpotUnavailableError
from src.test.fakes import CAR_ID, STATION_ID, Api, AsyncMock, Log, driver_session

NAMES = ["get_selected_vehicle", "find_compatible_stations", "get_charger_availability", "get_booking_slots", "compare_stations"]


def context():
    return ToolContext(driver=driver_session(), selected_car_id=CAR_ID, location={"lat": 9.98, "lng": 76.28})


def registry(api=None):
    return create_driver_tools(api or Api(), Log())


def test_has_exactly_the_read_only_tools():
    assert registry().names() == NAMES


@pytest.mark.parametrize("name", ["create_booking", "pay", "run_query", "", None, 42])
async def test_refuses_a_tool_not_on_the_list(name):
    api = Api()
    r = await registry(api).execute(name, {}, context())
    assert (r["ok"], r["error"]["code"]) == (False, "UNKNOWN_TOOL") and api.calls() == 0


def test_refuses_duplicate_names():
    class Args(BaseModel):
        pass

    async def run(*_):
        return ok(1)

    tool = AgentTool("x", "x", Args, run)
    with pytest.raises(ValueError, match="Duplicate"):
        ToolRegistry([tool, tool], Log())


@pytest.mark.parametrize(
    ("tool", "args"),
    [
        ("find_compatible_stations", {"sortBy": "nearest", "userId": "64b000000000000000000099"}),
        ("find_compatible_stations", {"tariffPaisePerKwh": 1}),
        ("find_compatible_stations", {"sortBy": "best"}),
        ("find_compatible_stations", {"limit": 50}),
        ("find_compatible_stations", {"maxDistanceKm": -3}),
        ("find_compatible_stations", {"maxDistanceKm": "10"}),
        ("get_charger_availability", {"stationIds": ["Marine Drive Hub"]}),
        ("get_charger_availability", {"stationIds": [f"64b0000000000000000000a{i}" for i in range(6)]}),
        ("compare_stations", {"stationIds": [STATION_ID, STATION_ID]}),
        ("compare_stations", {"stationIds": [STATION_ID]}),
        ("get_booking_slots", {"stationId": STATION_ID, "date": "next friday"}),
        ("get_booking_slots", {"stationId": STATION_ID, "date": "today", "chargerIndex": 99}),
        ("get_booking_slots", {"date": "today"}),
        ("get_selected_vehicle", {"carId": "64b0000000000000000000c9"}),
        ("find_compatible_stations", [1, 2]),
        ("find_compatible_stations", "{sortBy: nearest"),
    ],
)
async def test_invalid_arguments_before_any_call(tool, args):
    api = Api()
    r = await registry(api).execute(tool, args, context())
    assert (r["ok"], r["error"]["code"]) == (False, "INVALID_ARGUMENTS") and api.calls() == 0


async def test_lists_each_problem_with_its_field():
    r = await registry().execute("find_compatible_stations", {"limit": 0, "sortBy": "best"}, context())
    assert sorted(i["path"] for i in r["error"]["details"]["issues"]) == ["limit", "sortBy"]


@pytest.mark.parametrize("args", ['{"sortBy":"cheapest"}', None])
async def test_accepts_a_json_string_and_no_arguments(args):
    api = Api(list_cars=AsyncMock(return_value=[]))
    r = await registry(api).execute("find_compatible_stations", args, context())
    assert r["error"]["code"] == "NO_VEHICLES"  # got past validation


def test_definitions_are_strict_and_take_no_identity_price_or_availability():
    definitions = registry().definitions()
    assert [d["name"] for d in definitions] == NAMES
    forbidden = re.compile(
        r"^(userId|user|driverId|role|tariff\w*|price\w*|amount\w*|\w*Paise|cost\w*|available|isAvailable|availability|distanceKm|straightLineKm"
        r"|lat|lng|latitude|longitude|location|ownerReportedStatus|recordedOccupancy|status|carId)$",
        re.I,
    )

    def fields(node):
        if not isinstance(node, dict):
            return
        for name, child in node.get("properties", {}).items():
            yield name
            yield from fields(child)
        yield from fields(node.get("items"))
        for child in [*node.get("anyOf", []), *node.get("oneOf", [])]:
            yield from fields(child)

    for d in definitions:
        assert d["parameters"]["type"] == "object" and d["parameters"]["additionalProperties"] is False
        assert "$schema" not in d["parameters"]
        assert not [f for f in fields(d["parameters"]) if forbidden.match(f)]
    find = next(d for d in definitions if d["name"] == "find_compatible_stations")["parameters"]
    assert sorted(find["properties"]) == ["limit", "maxDistanceKm", "minPowerKw", "onlyLikelyAvailable", "sortBy"]
    assert find.get("required", []) == []


@pytest.mark.parametrize(
    ("error", "code"),
    [
        (EvSpotApiError(401, "UNAUTHENTICATED", "Please sign in"), "SESSION_EXPIRED"),
        (EvSpotApiError(404, "NOT_FOUND", "Car not found."), "NOT_FOUND"),
        (EvSpotApiError(429, "RATE_LIMITED", "Too many"), "RATE_LIMITED"),
        (EvSpotApiError(400, "VALIDATION", "This charger does not fit your car."), "REJECTED_BY_EVSPOT"),
        (EvSpotUnavailableError("timeout"), "EVSPOT_UNAVAILABLE"),
        (RuntimeError("bug"), "INTERNAL"),
    ],
)
async def test_failures_become_explainable_results(error, code):
    r = await registry(Api(list_cars=AsyncMock(side_effect=error))).execute("get_selected_vehicle", {}, context())
    assert (r["ok"], r["error"]["code"]) == (False, code)
    if code == "REJECTED_BY_EVSPOT":
        assert r["error"]["message"] == "This charger does not fit your car."
        assert r["error"]["details"] == {"status": 400, "evspotCode": "VALIDATION"}
