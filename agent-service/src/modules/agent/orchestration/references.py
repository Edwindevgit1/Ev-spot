"""
Station references. The model never sees or sends a station id: it refers to "1", "2", ... (a position in the latest
list shown to the driver) or "selected" (the station the driver selected on the map). They are resolved here, only
against this driver's own conversation state. Anything missing, outdated or ambiguous becomes a question to the driver.

The state is a dict: lastResults [{position, stationId, name}], lastResultsAt?, selectedStation? {stationId, name},
lastSlots? {stationId, name, date, at, chargerIndex?, window?, listedChargers?}, pendingSlots? {stationId?, name, date,
text, continuing, ask, charger?, answeredCharger?, skipped?, selectedId?, at}.

A clarification is {code, message, values?}.
"""

from datetime import datetime
from typing import Any

from src.shared.utils.js import to_ms

# Results older than this may have changed (availability, prices, even whether the station is usable).
RESULTS_MAX_AGE_MS = 30 * 60_000


def _ask(code: str, message: str, values: dict[str, int] | None = None) -> dict[str, Any]:
    clarification: dict[str, Any] = {"code": code, "message": message}
    if values is not None:
        clarification["values"] = values
    return {"ok": False, "clarification": clarification}


def resolve_station_refs(refs: list[Any], state: dict[str, Any], now: datetime, min_distinct: int = 1) -> dict[str, Any]:
    """{"ok": True, "stations": [{stationId, name}]} or {"ok": False, "clarification": {...}}."""
    out: list[dict[str, str]] = []
    for ref in refs:
        if ref == "selected":
            if not state.get("selectedStation"):
                return _ask("NO_SELECTION", "No station is selected on the map. Select one on the map, or tell me its number from the list.")
            out.append(state["selectedStation"])
            continue
        results = state["lastResults"]
        if not results:
            return _ask("NO_RESULTS", "I haven't shown you any stations in this conversation yet. Ask me to find stations first, or select one on the map.")
        listed_at = state.get("lastResultsAt")
        if listed_at is None or to_ms(now) - to_ms(listed_at) > RESULTS_MAX_AGE_MS:
            return _ask("STALE_RESULTS", "The station list I showed earlier is out of date and may have changed. Ask me to search again, and then tell me which one you mean.")
        hit = next((r for r in results if r["position"] == ref), None)
        if hit is None:
            n = len(results)
            more = f"–{n}" if n > 1 else ""
            return _ask("OUT_OF_RANGE", f"I only showed {n} station{'' if n == 1 else 's'}. Which one do you mean (1{more})?", {"shown": n})
        out.append({"stationId": hit["stationId"], "name": hit["name"]})
    distinct = list({s["stationId"]: s for s in out}.values())
    if len(distinct) < min_distinct:
        return _ask("SAME_STATION", f"Those all refer to the same station. Which {min_distinct} different stations do you mean?", {"required": min_distinct})
    return {"ok": True, "stations": [dict(s) for s in distinct]}
