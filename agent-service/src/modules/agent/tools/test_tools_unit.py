import copy

import pytest

from src.modules.agent.tools.index import create_driver_tools
from src.modules.agent.tools.types import ToolContext
from src.test.fakes import CAR, CAR_ID, S1, S2, S3, Api, AsyncMock, Log, avail_of, driver_session, nearby_of

S4 = "64b0000000000000000000d4"
DRIVER = driver_session()
HERE = {"lat": 9.98, "lng": 76.28}


def near(station_id, km):
    n = copy.deepcopy(nearby_of(station_id, f"Hub {station_id[-2:]}", km))
    n["station"]["tariffPaisePerKwh"] = 999999
    return n


def nearby(stations, truncated=False):
    return {"limit": 20, "truncated": truncated, "stations": stations}


def avail(station_id, tariff, status, chargers):
    return avail_of(station_id, f"Hub {station_id[-2:]}", tariff, status, chargers)


def availability(stations, unavailable=()):
    return {
        "checkedAt": "2026-12-20T05:00:00.000Z",
        "physicalAvailability": "not_verified",
        "notice": "EV Spot has no live charger telemetry.",
        "stations": stations,
        "unavailableStationIds": list(unavailable),
    }


def fake_api(**over):
    defaults = {
        "list_cars": AsyncMock(return_value=[CAR]),
        "nearby_stations": AsyncMock(return_value=nearby([near(S1, 1.5), near(S2, 3.0), near(S3, 4.2)])),
        "charger_availability": AsyncMock(
            return_value=availability(
                [
                    avail(S1, 1800, "available", [(30, True, "in_use")]),
                    avail(S2, 1200, "available", [(60, True, "free"), (22, False, "free")]),
                    avail(S3, 1000, "offline", [(120, True, "free")]),
                ]
            )
        ),
        "booking_slots": AsyncMock(side_effect=lambda _c, q, *_: {"stationId": q["stationId"], "date": q["date"], "timeZone": "Asia/Kolkata", "slotMinutes": 60, "checkedAt": "x", "chargers": []}),
        "driving_route": AsyncMock(return_value={"distanceMeters": 2345, "durationSeconds": 421}),
    }
    return Api(**{**defaults, **over})


async def run(api, tool, args, **over):
    ctx = ToolContext(**{"driver": DRIVER, "selected_car_id": CAR_ID, "location": HERE, "request_id": "rid-1", **over})
    return await create_driver_tools(api, Log()).execute(tool, args, ctx)


async def data(api, tool, args, **over):
    r = await run(api, tool, args, **over)
    assert r["ok"], r
    return r["data"]


async def find(api=None, args=None, **over):
    return await data(api or fake_api(), "find_compatible_stations", args or {}, **over)


def ids(stations):
    return [s["stationId"] for s in stations]


async def test_the_selected_vehicle_as_the_server_lists_it():
    api = fake_api()
    assert await data(api, "get_selected_vehicle", {}) == {
        "vehicle": {"id": CAR_ID, "nickname": "Nexon", "registrationNumber": "KL-07-AB-1", "connectorType": "CCS2", "batteryKwh": 40},
        "notRecordedByEvSpot": ["make", "model", "maximum charging power"],
    }
    api.list_cars.assert_awaited_once_with(DRIVER.credentials, "rid-1")


@pytest.mark.parametrize(
    ("car_id", "cars", "code"),
    [(None, [CAR], "VEHICLE_SELECTION_REQUIRED"), ("64b0000000000000000000ff", [CAR], "VEHICLE_NOT_FOUND"), (CAR_ID, [], "NO_VEHICLES")],
)
async def test_vehicle_problems(car_id, cars, code):
    r = await run(fake_api(list_cars=AsyncMock(return_value=cars)), "get_selected_vehicle", {}, selected_car_id=car_id)
    assert r["error"]["code"] == code
    if code == "VEHICLE_SELECTION_REQUIRED":
        assert [(c["id"], c["nickname"]) for c in r["error"]["details"]["cars"]] == [(CAR_ID, "Nexon")]


async def test_ranks_with_the_servers_numbers_only():
    api = fake_api()
    d = await find(api, {"sortBy": "cheapest"})
    assert api.nearby_stations.await_args.args == (DRIVER.credentials, CAR_ID, HERE, "rid-1")
    assert api.charger_availability.await_args.args == (DRIVER.credentials, [S1, S2, S3], CAR_ID, "rid-1")
    assert [(s["rank"], s["stationId"], s["tariffPaisePerKwh"], s["straightLineKm"], s["maxCompatiblePowerKw"], s["likelyAvailable"]) for s in d["stations"]] == [
        (1, S3, 1000, 4.2, 120, False),
        (2, S2, 1200, 3.0, 60, True),
        (3, S1, 1800, 1.5, 30, False),
    ]
    assert d["stations"][0]["drivingRoute"] == {"distanceKm": 2.3, "durationMinutes": 8}
    assert d["availability"] == {"physicalAvailability": "not_verified", "notice": "EV Spot has no live charger telemetry.", "checkedAt": "2026-12-20T05:00:00.000Z"}
    assert (d["basis"]["origin"], d["basis"]["sortBy"]) == ("driver_current_location", "cheapest")


async def test_nearest_available_differs_from_nearest():
    assert ids((await find(args={"limit": 1}))["stations"]) == [S1]
    assert ids((await find(args={"onlyLikelyAvailable": True, "limit": 1}))["stations"]) == [S2]


async def test_leaves_out_a_declined_station_and_names_it():
    d = await find(args={"limit": 5}, declined_station_ids=[S1])
    assert S1 not in ids(d["stations"]) and S2 in ids(d["stations"])
    assert d["declined"] == [{"stationId": S1, "name": "Hub d1"}]


async def test_when_every_station_was_declined():
    api = fake_api()
    d = await find(api, {"limit": 5}, declined_station_ids=[S1, S2, S3])
    assert d["stations"] == [] and ids(d["declined"]) == [S1, S2, S3] and api.charger_availability.await_count == 0


async def test_names_a_station_beyond_the_radius_only_without_a_requested_distance():

    def far():
        return fake_api(nearby_stations=AsyncMock(return_value=nearby([near(S1, 1.5), near(S4, 160)])))

    d = await find(far(), {"limit": 5})
    assert ids(d["stations"]) == [S1] and d["beyondRadius"] == {"capKm": 150, "stations": [{"name": "Hub d4", "distanceKm": 160}]}
    assert (await find(far(), {"maxDistanceKm": 200, "limit": 5}))["beyondRadius"] is None


async def test_an_unmet_preference_shows_alternatives_with_travel_times():
    d = await find(args={"maxDistanceKm": 1, "limit": 2})
    assert d["stations"] == []
    assert d["unmet"]["reasons"] == ["No compatible station is within 1 km. The nearest is 1.5 km away in a straight line."]
    assert ids(d["unmet"]["alternatives"]) == [S1, S2]
    assert d["unmet"]["alternatives"][0]["drivingRoute"] == {"distanceKm": 2.3, "durationMinutes": 8}


async def test_a_failed_route_is_left_empty():
    d = await find(fake_api(driving_route=AsyncMock(side_effect=RuntimeError("osrm down"))))
    assert all(s["drivingRoute"] is None for s in d["stations"])


async def test_drops_a_station_gone_between_the_two_calls():
    api = fake_api(charger_availability=AsyncMock(return_value=availability([avail(S2, 1200, "available", [(60, True, "free")])], [S1, S3])))
    d = await find(api, {"limit": 5})
    assert ids(d["stations"]) == [S2] and d["considered"] == 1


async def test_says_when_no_station_anywhere_fits():
    api = fake_api(nearby_stations=AsyncMock(return_value=nearby([])))
    d = await find(api)
    assert d["stations"] == [] and d["unmet"]["reasons"] == ["No approved EV Spot station has a CCS2 charger right now."]
    assert (d["searchScope"]["stationsSearched"], d["searchScope"]["networkWide"]) == (0, True)
    assert api.charger_availability.await_count == 0


@pytest.mark.parametrize(("over", "code"), [({"location": None}, "LOCATION_REQUIRED"), ({"selected_car_id": None}, "VEHICLE_SELECTION_REQUIRED")])
async def test_needs_location_and_car_first(over, code):
    api = fake_api()
    r = await run(api, "find_compatible_stations", {}, **over)
    assert r["error"]["code"] == code and api.nearby_stations.await_count == 0


@pytest.mark.parametrize(("over", "car"), [({}, CAR_ID), ({"selected_car_id": None}, None)])
async def test_availability_is_the_servers_answer(over, car):
    api = fake_api()
    d = await data(api, "get_charger_availability", {"stationIds": [S2.upper()]}, **over)
    api.charger_availability.assert_awaited_once_with(DRIVER.credentials, [S2], car, "rid-1")
    assert d["physicalAvailability"] == "not_verified" and d["notice"]


async def test_slot_dates_pass_to_the_server_unchanged():
    api = fake_api()
    for args in ({"date": "today"}, {"date": "tomorrow", "chargerIndex": 0}, {"date": "2026-12-30"}):
        d = await data(api, "get_booking_slots", {"stationId": S2, **args})
        assert "Booking checks the slot again" in d["note"]
    assert [c.args[1] for c in api.booking_slots.await_args_list] == [
        {"stationId": S2, "carId": CAR_ID, "date": "today"},
        {"stationId": S2, "carId": CAR_ID, "date": "tomorrow", "chargerIndex": 0},
        {"stationId": S2, "carId": CAR_ID, "date": "2026-12-30"},
    ]


async def test_slots_need_a_car():
    r = await run(fake_api(), "get_booking_slots", {"stationId": S2, "date": "today"}, selected_car_id=None)
    assert r["error"]["code"] == "VEHICLE_SELECTION_REQUIRED"


# ---------- the server returns only the nearest stations, and the answer says so ----------


def truncated_api():
    return fake_api(nearby_stations=AsyncMock(return_value=nearby([near(S1, 1.5), near(S2, 3.0), near(S3, 4.2)], True)))


async def test_the_whole_network_when_nothing_was_cut():
    assert (await find(args={"sortBy": "cheapest"}))["searchScope"] == {
        "stationsSearched": 3,
        "serverLimit": 20,
        "truncated": False,
        "searchedRadiusKm": None,
        "distanceBasis": "straight_line",
        "networkWide": True,
        "note": "Searched all 3 compatible EV Spot stations.",
    }


async def test_cheapest_of_a_cut_list_is_not_network_wide():
    scope = (await find(truncated_api(), {"sortBy": "cheapest"}))["searchScope"]
    assert (scope["stationsSearched"], scope["truncated"], scope["searchedRadiusKm"], scope["networkWide"]) == (3, True, 4.2, False)
    assert scope["note"] == (
        "Searched only the 3 nearest compatible stations EV Spot returned (all within about 4.2 km). A station farther away could rank higher for this request, "
        "so these are the best of those 3, not necessarily of the whole network."
    )


@pytest.mark.parametrize(
    ("args", "network_wide"),
    [({"limit": 2}, True), ({"onlyLikelyAvailable": True, "limit": 3}, False), ({"sortBy": "cheapest", "maxDistanceKm": 4}, True)],
)
async def test_what_a_cut_list_can_claim(args, network_wide):
    scope = (await find(truncated_api(), args))["searchScope"]
    assert scope["networkWide"] is network_wide
    if args == {"limit": 2}:
        assert "hold for the whole network" in scope["note"]


async def test_an_unmet_preference_is_explained_for_the_searched_set():
    assert (await find(truncated_api(), {"minPowerKw": 200}))["unmet"]["reasons"] == [
        "Among the 3 nearest compatible stations searched (all within about 4.2 km), there is no compatible charger of 200 kW or more. The fastest stated is 120 kW."
    ]


async def test_compare_says_what_cannot_be_compared_and_names_the_best():
    api = fake_api(
        charger_availability=AsyncMock(
            return_value=availability(
                [
                    avail(S1, 1800, "available", [(30, True, "free")]),
                    avail(S2, 1200, "busy", [(60, True, "free")]),
                    avail(S4, 900, "available", [(22, False, "free")]),
                ],
                [S3],
            )
        ),
        nearby_stations=AsyncMock(return_value=nearby([near(S1, 1.5), near(S2, 3.0)])),
    )
    d = await data(api, "compare_stations", {"stationIds": [S2, S1, S3, S4]})
    assert [(s["stationId"], s["comparable"]) for s in d["stations"]] == [(S2, True), (S1, True), (S3, False), (S4, False)]
    assert d["stations"][2]["note"] == "Not a station you can use right now."
    assert d["stations"][3]["note"] == "Has no charger that fits your CCS2 car."
    assert d["best"] == {"nearest": S1, "cheapest": S2, "fastest": S2, "nearestLikelyAvailable": S1}
    assert "compared stations only" in d["bestScope"]
    assert d["stations"][0]["drivingRoute"] == {"distanceKm": 2.3, "durationMinutes": 8}
