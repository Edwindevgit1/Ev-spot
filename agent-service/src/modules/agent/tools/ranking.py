"""
Station ranking: plain code over values the EV Spot server returned. The model picks the criterion; it never supplies or
adjusts a distance, price, power or availability, and nothing here invents one.

A candidate is a dict: stationId, stationCode?, name, address, latitude, longitude, straightLineKm, tariffPaisePerKwh,
maxCompatiblePowerKw?, compatibleChargers, recordedFreeCompatibleChargers, ownerReportedStatus.
"""

from typing import Any

from src.shared.utils.js import num


def is_likely_available(c: dict[str, Any]) -> bool:
    """The owner says available AND EV Spot records a fitting charger as free. Neither is physical verification."""
    return c["ownerReportedStatus"] == "available" and c["recordedFreeCompatibleChargers"] > 0


def _power_desc(c: dict[str, Any]) -> float:
    """Higher power first; a charger whose power is not stated comes last."""
    return -c.get("maxCompatiblePowerKw", -1)


_SORT = {
    "nearest": lambda c: (c["straightLineKm"], c["tariffPaisePerKwh"], _power_desc(c), c["stationId"]),
    "cheapest": lambda c: (c["tariffPaisePerKwh"], c["straightLineKm"], c["stationId"]),
    "fastest": lambda c: (_power_desc(c), c["straightLineKm"], c["stationId"]),
}


def _scoped(scope: dict[str, Any] | None, sentence: str) -> str:
    """ "Among the 20 nearest ..." when the search was cut short; otherwise the plain sentence."""
    if scope and scope.get("truncated"):
        return f"Among the {scope['searched']} nearest compatible stations searched (all within about {num(scope['radiusKm'])} km), {sentence}"
    return sentence[:1].upper() + sentence[1:]


def _reason_text(d: dict[str, Any], scope: dict[str, Any] | None) -> str:
    if d["kind"] == "max_distance":
        # True of the whole network: the searched stations are the nearest ones.
        return f"No compatible station is within {num(d['requestedKm'])} km. The nearest is {num(d['nearestKm'])} km away in a straight line."
    if d["kind"] == "min_power":
        if d["fastestKw"] is not None:
            return _scoped(scope, f"there is no compatible charger of {num(d['requestedKw'])} kW or more. The fastest stated is {num(d['fastestKw'])} kW.")
        return _scoped(scope, f"no compatible station states its charger power, so none can be shown as {num(d['requestedKw'])} kW or more.")
    if d["kind"] == "likely_available":
        return _scoped(
            scope, 'no compatible station is likely available right now: none has both the owner\'s status "available" and a fitting charger with no session or booking recorded in EV Spot.'
        )
    return _scoped(scope, "some compatible stations meet each of these preferences, but none meets all of them together.")


def _filters_for(p: dict[str, Any]) -> list[tuple[Any, Any]]:
    """(test, detail) pairs."""
    filters: list[tuple[Any, Any]] = []
    max_km = p.get("maxDistanceKm")
    if max_km is not None:
        filters.append(
            (
                lambda c: c["straightLineKm"] <= max_km,
                lambda every: {"kind": "max_distance", "requestedKm": max_km, "nearestKm": min(c["straightLineKm"] for c in every)},
            )
        )
    min_kw = p.get("minPowerKw")
    if min_kw is not None:

        def detail(every: list[dict[str, Any]]) -> dict[str, Any]:
            stated = [c["maxCompatiblePowerKw"] for c in every if c.get("maxCompatiblePowerKw") is not None]
            return {"kind": "min_power", "requestedKw": min_kw, "fastestKw": max(stated) if stated else None}

        filters.append((lambda c: c.get("maxCompatiblePowerKw") is not None and c["maxCompatiblePowerKw"] >= min_kw, detail))
    if p.get("onlyLikelyAvailable"):
        filters.append((is_likely_available, lambda _: {"kind": "likely_available"}))
    return filters


def _ranked(rows: list[dict[str, Any]], limit: int) -> list[dict[str, Any]]:
    return [{**c, "rank": i + 1, "likelyAvailable": is_likely_available(c)} for i, c in enumerate(rows[:limit])]


def rank_stations(candidates: list[dict[str, Any]], prefs: dict[str, Any], scope: dict[str, Any] | None = None) -> dict[str, Any]:
    ordered = sorted(candidates, key=_SORT[prefs["sortBy"]])
    filters = _filters_for(prefs)
    matching = [c for c in ordered if all(test(c) for test, _ in filters)]
    base = {"sortBy": prefs["sortBy"], "considered": len(candidates), "matched": len(matching)}
    if matching or not candidates:
        return {**base, "stations": _ranked(matching, prefs["limit"]), "unmet": None}
    failing = [detail for test, detail in filters if not any(map(test, ordered))]
    details = [detail(ordered) for detail in failing] if failing else [{"kind": "combination"}]
    unmet = {"reasons": [_reason_text(d, scope) for d in details], "details": details, "alternatives": _ranked(ordered, prefs["limit"])}
    return {**base, "stations": [], "unmet": unmet}
