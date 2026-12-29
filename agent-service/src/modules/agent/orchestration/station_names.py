"""
A station the driver calls by its name. The model and the reference rules only know stations by their number in the
conversation's list, so a named station is put on that list and the name in the message becomes "station N".
"""

from datetime import datetime
from typing import Any

from src.shared.utils.js import rx, to_ms

from .references import RESULTS_MAX_AGE_MS

# The most stations the list can point at (see Ref in catalog.py).
_LIST_MAX = 20
_WORD = rx(r"[^\W_]+|\d+")
_PART = rx(r"\d+|[^\W\d_]+")
# A name made only of these could be any station: "charging station" in a message does not name it.
_GENERIC = {"ev", "charge", "charger", "chargers", "charging", "station", "stations", "point", "hub", "spot", "the", "a", "my", "new"}


def _pattern(name: str) -> Any:
    """Matches the name however it is spaced or punctuated: "Station-3", "station 3" and "station3" are one name."""
    parts = [p for word in _WORD.findall(name.lower()) for p in _PART.findall(word)]
    if not parts or all(p in _GENERIC for p in parts) or len("".join(parts)) < 3:
        return None
    return rx(r"(?<![^\W_])(?:(?:station|stn)\s+)?" + r"[\W_]*".join(parts) + r"(?![^\W_])")


def named_stations(text: str, stations: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """[{"span": (start, end), "stations": [{stationId, name}]}] for each name in the text, the longest name first."""
    found: dict[tuple[int, int], dict[str, dict[str, str]]] = {}
    for station in stations:
        pattern = _pattern(station["name"])
        for m in pattern.finditer(text) if pattern else ():
            found.setdefault(m.span(), {})[station["id"]] = {"stationId": station["id"], "name": station["name"]}
    out: list[dict[str, Any]] = []
    # "Green Hub Kochi" names one station, not also the one called "Green Hub".
    for start, end in sorted(found, key=lambda s: (s[0] - s[1], s[0])):
        if all(end <= o["span"][0] or start >= o["span"][1] for o in out):
            out.append({"span": (start, end), "stations": list(found[(start, end)].values())})
    return out


def refer_by_number(text: str, named: list[dict[str, Any]], state: dict[str, Any], now: datetime) -> str:
    """
    Puts each named station on the conversation's list (changes `state`) and returns the message with "station N" in place
    of the name. A list that is still current keeps its numbers; an old one is replaced.
    """
    listed_at = state.get("lastResultsAt")
    fresh = listed_at is not None and to_ms(now) - to_ms(listed_at) <= RESULTS_MAX_AGE_MS
    results = list(state["lastResults"]) if fresh else []
    wanted = [n["stations"][0] for n in named]
    if len(results) + len(wanted) > _LIST_MAX:
        results = []
    numbers: dict[str, int] = {r["stationId"]: r["position"] for r in results}
    for station in wanted:
        if station["stationId"] not in numbers:
            numbers[station["stationId"]] = len(results) + 1
            results.append({"position": len(results) + 1, **station})
    if results != state["lastResults"]:
        state["lastResults"] = results
        state["lastResultsAt"] = now
    for n in sorted(named, key=lambda n: n["span"][0], reverse=True):
        start, end = n["span"]
        text = f"{text[:start]}station {numbers[n['stations'][0]['stationId']]}{text[end:]}"
    return text
