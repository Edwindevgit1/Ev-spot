from typing import Any, Literal

from pydantic import Field

from src.modules.agent.orchestration.intent import MAX_SEARCH_KM
from src.shared.middlewares.validate_middleware import Int, Strict
from src.shared.utils.js import iso, now_utc, num

from .ranking import rank_stations
from .stations import availability_basis, driving_routes, straight_line_km, to_candidate
from .types import AgentTool, ToolContext, fail, ok
from .vehicle import resolve_vehicle, vehicle_summary

# Stations farther than this (straight line) are not offered unless the driver asks for another distance.
DEFAULT_MAX_DISTANCE_KM = 150
# The most favorites one answer lists: the availability endpoint takes this many ids.
MAX_FAVORITES_SHOWN = 20


class FindStationsArgs(Strict):
    sortBy: Literal["nearest", "cheapest", "fastest"] = Field("nearest", description="nearest: shortest distance. cheapest: lowest price per kWh. fastest: highest charger power.")
    onlyLikelyAvailable: bool = Field(False, description="Only stations that are likely to have a free compatible charger now.")
    maxDistanceKm: float = Field(None, gt=0, le=MAX_SEARCH_KM, description=f"Only stations within this many km. Defaults to {DEFAULT_MAX_DISTANCE_KM} km when not given.")  # type: ignore[assignment]
    minPowerKw: float = Field(None, gt=0, le=500, description="Only stations with a compatible charger of at least this power, in kW.")  # type: ignore[assignment]
    limit: Int = Field(3, ge=1, le=5, description="How many stations to show, 1 to 5.")


def search_scope(nearby: dict[str, Any], prefs: dict[str, Any], result: dict[str, Any]) -> dict[str, Any]:
    """
    What was searched, and whether the ranking holds for the whole network. The server returns only the nearest compatible
    stations. When it had more, a ranking of that subset is network-wide only if no station outside could rank higher.
    """
    searched = len(nearby["stations"])
    base = {"stationsSearched": searched, "serverLimit": nearby["limit"], "distanceBasis": "straight_line"}
    if not nearby["truncated"]:
        return {**base, "truncated": False, "searchedRadiusKm": None, "networkWide": True, "note": f"Searched all {searched} compatible EV Spot stations."}
    radius = nearby["stations"][-1]["distanceKm"]
    max_km = prefs.get("maxDistanceKm")
    network_wide = (max_km is not None and max_km < radius) or (
        prefs["sortBy"] == "nearest" and len(result["stations"]) == prefs["limit"] and all(s["straightLineKm"] < radius for s in result["stations"])
    )
    within = f"(all within about {num(radius)} km)"
    note = (
        f"Searched the {searched} nearest compatible stations EV Spot returned {within}. These results hold for the whole network: no station outside that set could rank higher for this request."
        if network_wide
        else f"Searched only the {searched} nearest compatible stations EV Spot returned {within}. A station farther away could rank higher for this request, so these are the best of those {searched}, not necessarily of the whole network."
    )
    return {**base, "truncated": True, "searchedRadiusKm": radius, "networkWide": network_wide, "note": note}


async def find_favorites(api: Any, args: FindStationsArgs, ctx: ToolContext, car: dict[str, Any]) -> dict[str, Any]:
    """
    The driver's saved stations that fit their car, and nothing else. No default radius: a saved station is shown however
    far it is. What is left out, and why, is said.
    """
    assert ctx.location
    creds = ctx.driver.credentials
    saved = await api.favorite_stations(creds, ctx.request_id)
    declined_ids = set(ctx.declined_station_ids or [])
    declined = [{"stationId": s["id"], "name": s["name"]} for s in saved["stations"] if s["id"] in declined_ids]
    still_open = [s for s in saved["stations"] if s["id"] not in declined_ids]
    fits = [s for s in still_open if any(c["type"] == car["connectorType"] for c in s["connectors"])]
    nearby = sorted(({"station": s, "distanceKm": straight_line_km(ctx.location, s)} for s in fits), key=lambda n: n["distanceKm"])
    checked = nearby[:MAX_FAVORITES_SHOWN]

    if checked:
        availability = await api.charger_availability(creds, [n["station"]["id"] for n in checked], car["id"], ctx.request_id)
    else:
        availability = {"checkedAt": iso(now_utc()), "physicalAvailability": "not_verified", "notice": "EV Spot has no live charger telemetry.", "stations": [], "unavailableStationIds": []}
    by_id = {a["stationId"]: a for a in availability["stations"]}
    candidates = [to_candidate(n, by_id[n["station"]["id"]]) for n in checked if n["station"]["id"] in by_id]

    asked = args.model_dump(exclude_unset=False)
    prefs = {k: v for k, v in asked.items() if v is not None}
    prefs["limit"] = MAX_FAVORITES_SHOWN
    result = rank_stations(candidates, prefs)
    unmet = result["unmet"]
    if not candidates:
        if not saved["stationIds"]:
            reason = "You have no favorite stations yet. Open a station on the map and choose Add to favorites."
        elif still_open and not fits:
            reason = f"None of your favorite stations has a {car['connectorType']} charger for your car."
        else:
            reason = "None of your favorite stations can be booked right now."
        unmet = {"reasons": [reason], "details": [{"kind": "no_favorites"}], "alternatives": []}

    shown = result["stations"] or (unmet or {}).get("alternatives", [])
    routes = await driving_routes(api, ctx, ctx.location, shown)

    def with_route(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        return [{**s, "drivingRoute": routes.get(s["stationId"])} for s in rows]

    notes = ["Only your favorite stations are listed."]
    misfits = [s["name"] for s in still_open if s not in fits]
    if misfits:
        notes.append(f"No charger that fits your car: {', '.join(misfits)}.")
    unbookable = len(saved["stationIds"]) - len(saved["stations"])
    if unbookable > 0:
        notes.append(f"{unbookable} saved station{'' if unbookable == 1 else 's'} cannot be booked right now.")
    if len(nearby) > len(checked):
        notes.append(f"Showing the {len(checked)} closest of {len(nearby)}.")

    return ok(
        {
            "vehicle": vehicle_summary(car),
            "basis": {
                "origin": "driver_current_location",
                "favoritesOnly": True,
                "sortBy": args.sortBy,
                "onlyLikelyAvailable": args.onlyLikelyAvailable,
                "maxDistanceKm": asked["maxDistanceKm"],
                "minPowerKw": asked["minPowerKw"],
            },
            "considered": result["considered"],
            "matched": result["matched"],
            "stations": with_route(result["stations"]),
            "declined": declined,
            "unmet": {"reasons": unmet["reasons"], "details": unmet["details"], "alternatives": with_route(unmet["alternatives"])} if unmet else None,
            "searchScope": {
                "stationsSearched": len(candidates),
                "serverLimit": MAX_FAVORITES_SHOWN,
                "truncated": False,
                "searchedRadiusKm": None,
                "distanceBasis": "straight_line",
                "networkWide": True,
                "note": " ".join(notes),
            },
            "availability": availability_basis(availability),
        }
    )


def find_compatible_stations_tool(api: Any) -> AgentTool:
    async def run(args: FindStationsArgs, ctx: ToolContext) -> dict[str, Any]:
        if not ctx.location:
            return fail("LOCATION_REQUIRED", "Your current location is needed. Allow location access on the map and try again.")
        car, failure = await resolve_vehicle(api, ctx)
        if failure:
            return failure
        assert car is not None
        if ctx.favorites_only:
            return await find_favorites(api, args, ctx, car)
        creds = ctx.driver.credentials
        asked = args.model_dump(exclude_unset=False)

        # The server's list: approved, usable stations with the car's connector, nearest first, up to its limit.
        nearby = await api.nearby_stations(creds, car["id"], ctx.location, ctx.request_id)
        # A station whose owner declined the driver's booking in this conversation is not offered as an alternative.
        declined_ids = set(ctx.declined_station_ids or [])
        declined = [{"stationId": n["station"]["id"], "name": n["station"]["name"]} for n in nearby["stations"] if n["station"]["id"] in declined_ids]
        still_open = [n for n in nearby["stations"] if n["station"]["id"] not in declined_ids]
        cap = asked["maxDistanceKm"] if asked["maxDistanceKm"] is not None else DEFAULT_MAX_DISTANCE_KM
        if not nearby["stations"]:
            # The server searches every station, so an empty list is true of the whole network.
            return ok(
                {
                    "vehicle": vehicle_summary(car),
                    "considered": 0,
                    "stations": [],
                    "unmet": {"reasons": [f"No approved EV Spot station has a {car['connectorType']} charger right now."], "details": [{"kind": "none_compatible"}], "alternatives": []},
                    "searchScope": {
                        "stationsSearched": 0,
                        "serverLimit": nearby["limit"],
                        "truncated": False,
                        "searchedRadiusKm": None,
                        "distanceBasis": "straight_line",
                        "networkWide": True,
                        "note": "Searched every EV Spot station.",
                    },
                }
            )
        # Nothing left to check (every nearby station was declined): no availability call, and an empty answer.
        if still_open:
            availability = await api.charger_availability(creds, [n["station"]["id"] for n in still_open], car["id"], ctx.request_id)
        else:
            availability = {"checkedAt": iso(now_utc()), "physicalAvailability": "not_verified", "notice": "EV Spot has no live charger telemetry.", "stations": [], "unavailableStationIds": []}
        by_id = {a["stationId"]: a for a in availability["stations"]}
        # A station that stopped being usable between the two calls is simply left out.
        candidates = [to_candidate(n, by_id[n["station"]["id"]]) for n in still_open if n["station"]["id"] in by_id]

        scope = {"truncated": nearby["truncated"], "searched": len(nearby["stations"]), "radiusKm": nearby["stations"][-1]["distanceKm"]}
        prefs = {k: v for k, v in asked.items() if v is not None}
        prefs["maxDistanceKm"] = cap
        # The distance shown is by road, which is longer than the straight line: a station past the limit by road is left
        # out too, and the next one takes its place until everything shown has been checked.
        routes: dict[str, Any] = {}
        too_far: set[str] = set()
        while True:
            result = rank_stations(candidates, prefs, scope, frozenset(too_far))
            shown = result["stations"] or (result["unmet"] or {}).get("alternatives", [])
            unchecked = [s for s in shown if s["stationId"] not in routes]
            if not unchecked:
                break
            routes.update(await driving_routes(api, ctx, ctx.location, unchecked))
            too_far.update(s["stationId"] for s in unchecked if (route := routes[s["stationId"]]) and route["distanceKm"] > cap)

        def with_route(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
            return [{**s, "drivingRoute": routes.get(s["stationId"])} for s in rows]

        unmet = result["unmet"]
        return ok(
            {
                "vehicle": vehicle_summary(car),
                "basis": {
                    "origin": "driver_current_location",
                    "sortBy": args.sortBy,
                    "onlyLikelyAvailable": args.onlyLikelyAvailable,
                    "maxDistanceKm": cap,
                    "minPowerKw": asked["minPowerKw"],
                },
                "considered": result["considered"],
                "matched": result["matched"],
                "stations": with_route(result["stations"]),
                "declined": declined,
                "unmet": {"reasons": unmet["reasons"], "details": unmet["details"], "alternatives": with_route(unmet["alternatives"])} if unmet else None,
                "searchScope": search_scope(nearby, prefs, result),
                "availability": availability_basis(availability),
            }
        )

    return AgentTool(
        "find_compatible_stations",
        "Find charging stations near the driver that fit their selected car, ranked nearest, cheapest or fastest. Can keep only stations likely to have a free charger, within a distance, or above a charger power.",
        FindStationsArgs,
        run,
    )
