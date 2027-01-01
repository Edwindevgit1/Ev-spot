"""Building ranking candidates and driving routes from the EV Spot API's answers."""

import asyncio
import math
from typing import Any

from src.shared.utils.js import compact, js_round

from .types import ToolContext


def max_compatible_power(a: dict[str, Any]) -> float | None:
    """The highest stated power among the chargers the server marked as fitting the car."""
    powers = [c["powerKw"] for c in a["chargers"] if c.get("compatibleWithCar") and c.get("powerKw") is not None]
    return max(powers) if powers else None


def to_candidate(n: dict[str, Any], a: dict[str, Any]) -> dict[str, Any]:
    station = n["station"]
    return compact(
        {
            "stationId": station["id"],
            "stationCode": station.get("code") or None,
            "name": station["name"],
            "address": station["address"],
            "latitude": station["latitude"],
            "longitude": station["longitude"],
            "straightLineKm": n["distanceKm"],
            "tariffPaisePerKwh": a["tariffPaisePerKwh"],
            "maxCompatiblePowerKw": max_compatible_power(a),
            "compatibleChargers": a["summary"].get("compatible", 0),
            "recordedFreeCompatibleChargers": a["summary"].get("recordedFreeCompatible", 0),
            "ownerReportedStatus": a["ownerReportedStatus"],
        }
    )


def straight_line_km(start: dict[str, float], station: dict[str, Any]) -> float:
    """The distance the station service gives for nearby stations, for a station that did not come from that search."""
    d_lat = math.radians(station["latitude"] - start["lat"])
    d_lng = math.radians(station["longitude"] - start["lng"])
    a = math.sin(d_lat / 2) ** 2 + math.cos(math.radians(start["lat"])) * math.cos(math.radians(station["latitude"])) * math.sin(d_lng / 2) ** 2
    return js_round(6371 * 2 * math.asin(min(1.0, math.sqrt(a))) * 10) / 10


def availability_basis(a: dict[str, Any]) -> dict[str, Any]:
    """The availability notice travels with every answer that mentions availability."""
    return {"physicalAvailability": a["physicalAvailability"], "notice": a["notice"], "checkedAt": a["checkedAt"]}


async def driving_routes(api: Any, ctx: ToolContext, start: dict[str, float], to: list[dict[str, Any]]) -> dict[str, Any]:
    """Driving distance and time per station. A route that cannot be found is None: never estimated here."""
    settled = await asyncio.gather(
        *[api.driving_route(ctx.driver.credentials, start, {"lat": s["latitude"], "lng": s["longitude"]}, ctx.request_id) for s in to],
        return_exceptions=True,
    )
    routes: dict[str, Any] = {}
    for station, r in zip(to, settled):
        routes[station["stationId"]] = None if isinstance(r, BaseException) else {"distanceKm": js_round(r["distanceMeters"] / 100) / 10, "durationMinutes": math.ceil(r["durationSeconds"] / 60)}
    return routes
