"""
Checks a booking request with EV Spot, as the driver, and returns what the driver is shown: the car is theirs and has a
battery size, the station is offered to them, the slot is in EV Spot's live list for that charger on the driver's slot date,
and the quote is for that same charger. Used when proposing and again when approving. Raises AppError (NOT_FOUND or
SLOT_UNAVAILABLE) when it can't be booked; EV Spot's own errors pass through.

It is given reads only (see shared/config/dependencies.py): checking never creates a booking.
"""

from datetime import datetime
from typing import Any

from src.shared.constants.error_codes import ERROR_CODES
from src.shared.constants.messages import ACTION_MESSAGES
from src.shared.constants.status_code import StatusCode
from src.shared.errors.app_error import AppError
from src.shared.utils.js import parse_date, to_ms


def slot_gone() -> AppError:
    return AppError(ACTION_MESSAGES.SLOT_UNAVAILABLE, StatusCode.CONFLICT, ERROR_CODES.SLOT_UNAVAILABLE)


async def check_booking(evspot: Any, driver: Any, p: dict[str, Any], request_id: str, now: datetime) -> dict[str, Any]:
    creds = driver.credentials
    cars = await evspot.list_cars(creds, request_id)
    car = next((c for c in cars if c["id"].lower() == p["carId"]), None)
    if not car or car.get("batteryKwh") is None:
        raise AppError(ACTION_MESSAGES.CAR_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND)

    availability = await evspot.charger_availability(creds, [p["stationId"]], p["carId"], request_id)
    station = next((s for s in availability["stations"] if s["stationId"].lower() == p["stationId"]), None)
    if not station:
        raise AppError(ACTION_MESSAGES.STATION_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND)

    # The slot must be in EV Spot's live list for this charger, on the date the driver's slot list came from.
    query = {"stationId": p["stationId"], "carId": p["carId"], "date": p["slotDate"], "chargerIndex": p["chargerIndex"]}
    slots = await evspot.booking_slots(creds, query, request_id)
    if slots["date"] != p["slotDate"]:
        raise slot_gone()
    charger = next((c for c in slots["chargers"] if c["chargerIndex"] == p["chargerIndex"]), None)
    start = to_ms(parse_date(p["startsAt"]))  # type: ignore[arg-type]

    def starts(s: dict[str, str]) -> bool:
        at = parse_date(s["startsAt"])
        return at is not None and to_ms(at) == start

    slot = next((s for s in charger["slots"] if starts(s)), None) if charger else None
    if not charger or not slot:
        raise slot_gone()

    # The quote needs battery levels. Without the driver's, any pair gives the fee and the charger; the energy is left out.
    with_levels = p.get("socCurrent") is not None
    quote_query = {k: p[k] for k in ("stationId", "carId", "chargerIndex")}
    quote_query.update({"socCurrent": p["socCurrent"], "socTarget": p["socTarget"]} if with_levels else {"socCurrent": 0, "socTarget": 100})
    quote = await evspot.booking_quote(creds, quote_query, request_id)
    # The quote must be for the same charger the slot is on; anything else is not what the driver picked.
    if quote["chargerIndex"] != p["chargerIndex"] or quote["chargerId"] != charger["chargerId"]:
        raise slot_gone()
    wallet = await evspot.wallet_balance(creds, request_id)

    ends_at = parse_date(slot["endsAt"])
    return {
        "stationName": station["name"][:120],
        "chargerId": charger["chargerId"],
        "connectorType": charger["connectorType"],
        **({"powerKw": charger["powerKw"]} if charger.get("powerKw") is not None else {}),
        **({"endsAt": ends_at} if ends_at else {}),
        **({"energyKwh": quote["energyKwh"], "estimatedCostPaise": quote["estimatedCostPaise"]} if with_levels else {}),
        "tariffPaisePerKwh": quote["tariffPaisePerKwh"],
        "bookingFeePaise": quote["amountPaise"],
        "walletBalancePaise": wallet["balancePaise"],
        "checkedAt": now,
    }
