"""
A walk-in action as the web app sees it. Every figure was read from EV Spot when the proposal was made; nothing is worked
out here. There is no fee, wallet balance, charger, slot or estimate: a walk-in has none until the owner reserves a charger
and charges, and what is paid is the exact energy afterwards.
"""

from typing import Any

from src.shared.utils.js import iso

from ..services.walk_in_errors import WALK_IN_FAILURE_TEXT, walk_in_result_message

WALK_IN_NOTICE = "Approving sends a walk-in request to the station. Nothing is charged now. The station owner picks a charger and starts the session, and you pay the exact energy after charging. It is not confirmed until the owner accepts."
WALK_IN_AVAILABILITY_NOTICE = "Availability is the owner's status and EV Spot's records of sessions and bookings, not a live reading from the charger."


def walk_in_warnings(d: dict[str, Any]) -> list[str]:
    """A busy or offline station refuses new requests, so that line is seen only on one proposed before the owner changed it."""
    out = []
    if d["ownerReportedStatus"] != "available":
        out.append(f"The owner reports this station as {d['ownerReportedStatus']}. It is not taking walk-ins.")
    if d["chargers"]["recordedFreeCompatible"] == 0:
        out.append("EV Spot has no free charger that fits your car recorded right now. You can still ask: the owner decides.")
    return out


def _failure_message(a: dict[str, Any]) -> str:
    f = a["failure"]
    if a["status"] == "outcome_unknown":
        return "Checking whether your request went through…"
    text = f.get("message") or WALK_IN_FAILURE_TEXT.get(f["code"]) or "The request did not go through."
    return f"{text} Nothing was requested." if f["stage"] == "before_create" else text


def to_walk_in_action_dto(a: dict[str, Any]) -> dict[str, Any]:
    d = a.get("display")
    walk_in: dict[str, Any] = {"stationId": a["params"]["stationId"], "carId": a["params"]["carId"]}
    if d:
        walk_in.update(
            {
                "stationName": d["stationName"],
                **({"stationCode": d["stationCode"]} if d.get("stationCode") else {}),
                "carLabel": d["carLabel"],
                "carConnectorType": d["carConnectorType"],
                "tariffPaisePerKwh": d["tariffPaisePerKwh"],
                "ownerReportedStatus": d["ownerReportedStatus"],
                "chargers": {k: d["chargers"][k] for k in ("total", "recordedFree", "compatible", "recordedFreeCompatible")},
                "compatibleChargers": [
                    {
                        "connectorType": c["connectorType"],
                        **({"powerKw": c["powerKw"]} if c.get("powerKw") is not None else {}),
                        "current": c["current"],
                        "recordedOccupancy": c["recordedOccupancy"],
                    }
                    for c in d["compatibleChargers"]
                ],
                "checkedAt": iso(d["checkedAt"]),
            }
        )
    out: dict[str, Any] = {
        "id": str(a["_id"]),
        "kind": "walk_in",
        "status": a["status"],
        "createdAt": iso(a["createdAt"]),
        "expiresAt": iso(a["expiresAt"]),
        "paramsHash": a["paramsHash"],
        "walkIn": walk_in,
    }
    result = a.get("result")
    if result:
        out["result"] = {
            "walkInId": result["walkInId"],
            "walkInStatus": result["walkInStatus"],
            **({"requestedAt": iso(result["requestedAt"])} if result.get("requestedAt") else {}),
            "message": walk_in_result_message(result["walkInStatus"]),
        }
    failure = a.get("failure")
    if failure:
        out["failure"] = {"stage": failure["stage"], "code": failure["code"], "message": _failure_message(a)}
    out["warnings"] = walk_in_warnings(d) if d else []
    out["notice"] = WALK_IN_NOTICE
    out["availabilityNotice"] = WALK_IN_AVAILABILITY_NOTICE
    return out
