"""
Looks at a walk-in request with EV Spot, as the driver: eligible with what the driver is shown, or the one reason it is not.
Used by the proposal (which turns the reason into an error) and by the approval (which re-checks with current data before
anything is sent). Reads only; EV Spot's own errors (an expired session, an outage) pass through. Every rule here is one
EV Spot itself applies when a walk-in is requested:
 - the car is the driver's and has a battery size;
 - the station is one a driver can use now, and its owner does not report it busy or offline;
 - the station has a charger with the car's connector;
 - the driver has no walk-in in progress.
It does not decide whether a charger is free: that is the owner's call after the request is sent.
"""

import asyncio
from datetime import datetime
from typing import Any

from src.shared.constants.error_codes import ERROR_CODES
from src.shared.constants.messages import ACTION_MESSAGES
from src.shared.constants.status_code import StatusCode
from src.shared.errors.app_error import AppError
from src.shared.utils.js import parse_date


async def inspect_walk_in(evspot: Any, driver: Any, p: dict[str, Any], request_id: str, now: datetime) -> dict[str, Any]:
    """{"ok": True, "display"} or {"ok": False, "reason": "car" | "station" | "closed" | "connector" | "active"}."""
    creds = driver.credentials
    car = next((c for c in await evspot.list_cars(creds, request_id) if c["id"].lower() == p["carId"]), None)
    if not car or car.get("batteryKwh") is None:
        return {"ok": False, "reason": "car"}

    availability, walk_ins = await asyncio.gather(evspot.charger_availability(creds, [p["stationId"]], p["carId"], request_id), evspot.list_walk_ins(creds, request_id))
    station = next((s for s in availability["stations"] if s["stationId"].lower() == p["stationId"]), None)
    if not station:
        return {"ok": False, "reason": "station"}
    if station["ownerReportedStatus"] != "available":
        return {"ok": False, "reason": "closed"}

    compatible = [c for c in station["chargers"] if c.get("compatibleWithCar") is True]
    if not compatible:
        return {"ok": False, "reason": "connector"}
    if any(w["active"] for w in walk_ins):
        return {"ok": False, "reason": "active"}

    def free(chargers: list[dict[str, Any]]) -> int:
        return sum(1 for c in chargers if c["recordedOccupancy"] == "free")

    label = f"{car['nickname']} · {car['registrationNumber']}" if car.get("registrationNumber") else car["nickname"]
    display = {
        "stationName": station["name"][:120],
        **({"stationCode": station["stationCode"][:20]} if station.get("stationCode") else {}),
        "carLabel": label[:120],
        "carConnectorType": car["connectorType"][:20],
        "tariffPaisePerKwh": station["tariffPaisePerKwh"],
        "ownerReportedStatus": station["ownerReportedStatus"],
        "chargers": {"total": len(station["chargers"]), "recordedFree": free(station["chargers"]), "compatible": len(compatible), "recordedFreeCompatible": free(compatible)},
        # By connector only: no id or index, so nothing here reads as a charger the driver (or the agent) has chosen.
        "compatibleChargers": [
            {
                "connectorType": c["connectorType"][:20],
                **({"powerKw": c["powerKw"]} if c.get("powerKw") is not None else {}),
                "current": c["current"],
                "recordedOccupancy": c["recordedOccupancy"],
            }
            for c in compatible
        ],
        # When EV Spot read its own records, as it says; the proposal's time only if it gave none we can read.
        "checkedAt": parse_date(availability["checkedAt"]) or now,
    }
    return {"ok": True, "display": display}


_REFUSALS = {
    "car": (ACTION_MESSAGES.WALK_IN_CAR_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND),
    "station": (ACTION_MESSAGES.WALK_IN_STATION_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND),
    "closed": (ACTION_MESSAGES.WALK_IN_STATION_CLOSED, StatusCode.CONFLICT, ERROR_CODES.VALIDATION),
    "connector": (ACTION_MESSAGES.WALK_IN_CONNECTOR_MISMATCH, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION),
    "active": (ACTION_MESSAGES.WALK_IN_ALREADY_ACTIVE, StatusCode.CONFLICT, ERROR_CODES.ALREADY_ACTIVE),
}


async def check_walk_in(evspot: Any, driver: Any, p: dict[str, Any], request_id: str, now: datetime) -> dict[str, Any]:
    """For a proposal: what the driver is shown, or an AppError saying why it can't be proposed."""
    r = await inspect_walk_in(evspot, driver, p, request_id, now)
    if r["ok"]:
        return r["display"]
    message, status, code = _REFUSALS[r["reason"]]
    raise AppError(message, status, code)
