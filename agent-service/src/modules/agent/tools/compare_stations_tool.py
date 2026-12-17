import asyncio
from typing import Any

from pydantic import Field, field_validator

from src.shared.middlewares.validate_middleware import Strict
from src.shared.utils.js import compact

from ..context.agent_context import ObjectIdStr
from .ranking import is_likely_available, rank_stations
from .stations import availability_basis, driving_routes, max_compatible_power, to_candidate
from .types import AgentTool, ToolContext, fail, ok
from .vehicle import resolve_vehicle, vehicle_summary


class CompareStationsArgs(Strict):
    stationIds: list[ObjectIdStr] = Field(min_length=2, max_length=5, description="The ids of 2 to 5 stations from earlier results.")

    @field_validator("stationIds")
    @classmethod
    def _once(cls, v: list[str]) -> list[str]:
        if len(set(v)) != len(v):
            raise ValueError("Each station only once.")
        return v


def compare_stations_tool(api: Any) -> AgentTool:
    async def run(args: CompareStationsArgs, ctx: ToolContext) -> dict[str, Any]:
        if not ctx.location:
            return fail("LOCATION_REQUIRED", "Your current location is needed. Allow location access on the map and try again.")
        car, failure = await resolve_vehicle(api, ctx)
        if failure:
            return failure
        assert car is not None
        creds = ctx.driver.credentials
        nearby, availability = await asyncio.gather(
            api.nearby_stations(creds, car["id"], ctx.location, ctx.request_id),
            api.charger_availability(creds, args.stationIds, car["id"], ctx.request_id),
        )
        nearby_by_id = {n["station"]["id"]: n for n in nearby["stations"]}
        avail_by_id = {a["stationId"]: a for a in availability["stations"]}

        comparable: list[dict[str, Any]] = []
        rows: list[dict[str, Any]] = []
        for station_id in args.stationIds:
            a = avail_by_id.get(station_id)
            if not a:
                rows.append({"stationId": station_id, "comparable": False, "note": "Not a station you can use right now."})
                continue
            if not a["summary"].get("compatible"):
                rows.append({"stationId": station_id, "name": a["name"], "comparable": False, "note": f"Has no charger that fits your {car['connectorType']} car."})
                continue
            n = nearby_by_id.get(station_id)
            if not n:
                rows.append(
                    compact(
                        {
                            "stationId": station_id,
                            "name": a["name"],
                            "comparable": False,
                            "note": f"Not among your {nearby['limit']} nearest compatible stations, so its distance was not worked out.",
                            "tariffPaisePerKwh": a["tariffPaisePerKwh"],
                            "maxCompatiblePowerKw": max_compatible_power(a),
                            "ownerReportedStatus": a["ownerReportedStatus"],
                        }
                    )
                )
                continue
            c = to_candidate(n, a)
            comparable.append(c)
            rows.append({**c, "comparable": True, "likelyAvailable": is_likely_available(c)})

        routes = await driving_routes(api, ctx, ctx.location, comparable)

        def best(sort_by: str, only_likely: bool = False) -> str | None:
            top = rank_stations(comparable, {"sortBy": sort_by, "onlyLikelyAvailable": only_likely, "limit": 1})["stations"]
            return top[0]["stationId"] if top else None

        return ok(
            {
                "vehicle": vehicle_summary(car),
                "stations": [{**r, "drivingRoute": routes.get(r["stationId"])} if r["comparable"] else r for r in rows],
                "best": {"nearest": best("nearest"), "cheapest": best("cheapest"), "fastest": best("fastest"), "nearestLikelyAvailable": best("nearest", True)},
                "bestScope": "Best among the compared stations only, by straight-line distance; other stations were not considered.",
                "nearbyLimit": nearby["limit"],
                "availability": availability_basis(availability),
            }
        )

    return AgentTool("compare_stations", "Compare 2 to 5 stations side by side for the selected car: distance, travel time, price, charger power and likely availability.", CompareStationsArgs, run)
