"""
A booking action as the web app sees it. Every figure was read from EV Spot when the proposal was made (the `display`
snapshot) or is the driver's own input; none comes from the language model. `paramsHash` is what an approval must send back.
`result.bookingStatus` is EV Spot's status for the booking, never inferred here.
"""

from typing import Any

from src.shared.utils.js import iso, num, to_fixed

from ..services.booking_errors import FAILURE_TEXT


def _rupees(paise: float) -> str:
    return num(paise / 100) if paise % 100 == 0 else to_fixed(paise / 100, 2)


def _result_message(r: dict[str, Any]) -> str:
    """Fixed wording from EV Spot's own booking status. Never "confirmed" unless EV Spot reports confirmed."""
    ref = f" ({r['reference']})" if r.get("reference") else ""
    if r.get("ownerDecision"):
        refund = f" ₹{_rupees(r['refundedPaise'])} has been refunded to your wallet." if r.get("refundedPaise") else ""
        said = f"The station rejected your booking request{ref}." if r["ownerDecision"] == "station_rejected" else f"The station cancelled your booking{ref}."
        return f"{said}{refund}"
    fee = f" ₹{_rupees(r['bookingFeePaise'])} was taken from your wallet." if r.get("bookingFeePaise") is not None else ""
    status = r.get("bookingStatus")
    if status == "pending":
        return f"Request sent{ref}. The station has not confirmed yet.{fee}"
    if status == "confirmed":
        return f"The station confirmed your booking{ref}."
    return f"Booking{ref} is {status if status is not None else 'recorded'}. See My bookings for details."


def _failure_message(a: dict[str, Any]) -> str:
    f = a["failure"]
    if a["status"] == "outcome_unknown":
        return "Checking whether your request went through…"
    text = f.get("message") or FAILURE_TEXT.get(f["code"]) or "The request did not go through."
    return f"{text} Nothing was booked." if f["stage"] == "before_create" else text


def _pick(source: dict[str, Any], *keys: str) -> dict[str, Any]:
    return {k: source[k] for k in keys if source.get(k) is not None}


def to_action_dto(a: dict[str, Any]) -> dict[str, Any]:
    d = a.get("display") or {}
    p = a["params"]
    fee = d.get("bookingFeePaise")
    result = a.get("result")
    failure = a.get("failure")
    booking = {
        "stationId": p["stationId"],
        **_pick(d, "stationName"),
        "carId": p["carId"],
        "chargerIndex": p["chargerIndex"],
        **_pick(d, "chargerId", "connectorType", "powerKw"),
        "startsAt": p["startsAt"],
        **({"endsAt": iso(d["endsAt"])} if d.get("endsAt") else {}),
        "slotDate": p["slotDate"],
        "socCurrent": p["socCurrent"],
        "socTarget": p["socTarget"],
        **_pick(d, "energyKwh", "tariffPaisePerKwh", "estimatedCostPaise", "bookingFeePaise"),
    }
    out: dict[str, Any] = {
        "id": str(a["_id"]),
        "kind": a["kind"],
        "status": a["status"],
        "createdAt": iso(a["createdAt"]),
        "expiresAt": iso(a["expiresAt"]),
        "paramsHash": a["paramsHash"],
        "booking": booking,
    }
    if d.get("walletBalancePaise") is not None and fee is not None:
        out["wallet"] = {
            "balancePaise": d["walletBalancePaise"],
            "sufficient": d["walletBalancePaise"] >= fee,
            **({"checkedAt": iso(d["checkedAt"])} if d.get("checkedAt") else {}),
        }
    if fee is not None:
        out["notice"] = f"Pay now: ₹{_rupees(fee)} booking fee. Charging cost is paid after charging. The station must confirm."
    if result:
        out["result"] = {
            "bookingId": result["bookingId"],
            **({k: result[k] for k in ("reference", "bookingStatus") if result.get(k)}),
            **_pick(result, "bookingFeePaise"),
            **({k: result[k] for k in ("ownerDecision", "ownerReason") if result.get(k)}),
            "message": _result_message(result),
        }
    if failure:
        out["failure"] = {"stage": failure["stage"], "code": failure["code"], "message": _failure_message(a)}
    return out
