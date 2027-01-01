"""
What the app shows with a reply, built only from tool results. Station facts reach the driver through these cards (and the
fixed-wording text built from the same data), never through the model's wording.
"""

from typing import Any

from src.shared.utils.js import compact

from .results import ExecutedTool


def shown_stations(d: dict[str, Any]) -> list[dict[str, Any]]:
    """The list shown for a station search: the matches, or the closest alternatives. Numbered from 1."""
    rows = d["stations"] or (d.get("unmet") or {}).get("alternatives") or []
    return [{**s, "position": i + 1} for i, s in enumerate(rows)]


def cards_for(executed: list[ExecutedTool]) -> list[dict[str, Any]]:
    cards: list[dict[str, Any]] = []
    for e in executed:
        if not e.ok:
            code = (e.error or {}).get("code")
            cars = ((e.error or {}).get("details") or {}).get("cars")
            if code in ("VEHICLE_SELECTION_REQUIRED", "VEHICLE_NOT_FOUND") and cars is not None:
                cards.append({"type": "vehicle_required", "cars": cars})
            if code == "LOCATION_REQUIRED":
                cards.append({"type": "location_required"})
            continue
        d = e.data
        if e.tool == "get_selected_vehicle":
            cards.append({"type": "vehicle", "vehicle": d["vehicle"], "notRecordedByEvSpot": d["notRecordedByEvSpot"]})
        elif e.tool == "find_compatible_stations":
            basis = d.get("basis") or {}
            availability = d.get("availability") or {}
            cards.append(
                {
                    "type": "stations",
                    **({"favoritesOnly": True} if basis.get("favoritesOnly") else {}),
                    "sortBy": basis.get("sortBy", "nearest"),
                    "onlyLikelyAvailable": basis.get("onlyLikelyAvailable", False),
                    "stations": shown_stations(d),
                    "unmet": {"reasons": d["unmet"]["reasons"]} if d.get("unmet") else None,
                    "searchScope": {"networkWide": d["searchScope"]["networkWide"], "note": d["searchScope"]["note"]},
                    **compact({"availabilityNotice": availability.get("notice"), "checkedAt": availability.get("checkedAt")}),
                }
            )
        elif e.tool == "get_charger_availability":
            cards.append({"type": "availability", "stations": d["stations"], "unavailableStationIds": d["unavailableStationIds"], "notice": d["notice"], "checkedAt": d["checkedAt"]})
        elif e.tool == "get_booking_slots":
            card = {"type": "slots", "stationId": d["stationId"], "date": d["date"], "timeZone": d["timeZone"], "chargers": d["chargers"]}
            card.update(compact({"stationName": e.station_names.get(d["stationId"]) or None, "timeFilter": d.get("timeFilter") or None}))
            cards.append(card)
        elif e.tool == "compare_stations":
            cards.append({"type": "comparison", "stations": d["stations"], "best": d["best"], "bestScope": d["bestScope"]})
    return cards
