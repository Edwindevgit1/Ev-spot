"""Between the stored conversation state (ObjectIds, a flat time window) and the state a turn works with (strings)."""

from datetime import datetime
from typing import Any

from bson import ObjectId


def _ref_pending(p: dict[str, Any]) -> dict[str, Any]:
    out = {"name": p.get("name") or "", "date": p["date"], "text": p.get("text") or "", "continuing": p["continuing"], "ask": p["ask"], "at": p["at"]}
    if p.get("stationId"):
        out["stationId"] = str(p["stationId"])
    if p.get("charger") is not None:
        out["charger"] = p["charger"]
    answered = p.get("answeredCharger")
    if answered:
        out["answeredCharger"] = answered if answered in ("car", "all") else int(answered)
    if p.get("skipped"):
        out["skipped"] = p["skipped"]
    if p.get("selectedId"):
        out["selectedId"] = str(p["selectedId"])
    return out


def _db_pending(p: dict[str, Any]) -> dict[str, Any]:
    out = {"name": p["name"][:80], "date": p["date"], "text": p["text"][:300], "continuing": p["continuing"], "ask": p["ask"], "at": p["at"]}
    if p.get("stationId"):
        out["stationId"] = ObjectId(p["stationId"])
    if p.get("charger") is not None:
        out["charger"] = p["charger"]
    if p.get("answeredCharger") is not None:
        out["answeredCharger"] = str(p["answeredCharger"])
    if p.get("skipped"):
        out["skipped"] = p["skipped"]
    if p.get("selectedId"):
        out["selectedId"] = ObjectId(p["selectedId"])
    return out


_WINDOW_FIELDS = (("fromMinute", "from"), ("toMinute", "to"), ("coversMinute", "covers"))


def _ref_slots(s: dict[str, Any]) -> dict[str, Any]:
    out = {"stationId": str(s["stationId"]), "name": s.get("name") or "", "date": s["date"], "at": s["at"]}
    if s.get("chargerIndex") is not None:
        out["chargerIndex"] = s["chargerIndex"]
    if s.get("listedChargers"):
        out["listedChargers"] = list(s["listedChargers"])
    window = {name: s[stored] for stored, name in _WINDOW_FIELDS if s.get(stored) is not None}
    if window:
        out["window"] = window
    return out


def _db_slots(s: dict[str, Any]) -> dict[str, Any]:
    out = {"stationId": ObjectId(s["stationId"]), "name": s["name"][:80], "date": s["date"], "at": s["at"]}
    if s.get("chargerIndex") is not None:
        out["chargerIndex"] = s["chargerIndex"]
    if s.get("listedChargers"):
        out["listedChargers"] = s["listedChargers"]
    window = s.get("window") or {}
    out.update({stored: window[name] for stored, name in _WINDOW_FIELDS if window.get(name) is not None})
    return out


def to_ref_state(s: dict[str, Any] | None) -> dict[str, Any]:
    s = s or {}
    out: dict[str, Any] = {"lastResults": [{"position": r["position"], "stationId": str(r["stationId"]), "name": r["name"]} for r in s.get("lastResults") or []]}
    if s.get("lastResultsAt"):
        out["lastResultsAt"] = s["lastResultsAt"]
    if s.get("selectedStation"):
        out["selectedStation"] = {"stationId": str(s["selectedStation"]["stationId"]), "name": s["selectedStation"]["name"]}
    if s.get("lastSlots"):
        out["lastSlots"] = _ref_slots(s["lastSlots"])
    if s.get("pendingSlots"):
        out["pendingSlots"] = _ref_pending(s["pendingSlots"])
    if s.get("pendingBooking"):
        out["pendingBooking"] = dict(s["pendingBooking"])
    return out


def to_db_state(s: dict[str, Any], previous: dict[str, Any] | None, now: datetime) -> dict[str, Any]:
    out: dict[str, Any] = {"lastResults": [{"position": r["position"], "stationId": ObjectId(r["stationId"]), "name": r["name"][:80]} for r in s["lastResults"]]}
    if s.get("lastResultsAt"):
        out["lastResultsAt"] = s["lastResultsAt"]
    selected = s.get("selectedStation")
    if selected:
        before = (previous or {}).get("selectedStation")
        selected_at = before["selectedAt"] if before and str(before["stationId"]) == selected["stationId"] else now
        out["selectedStation"] = {"stationId": ObjectId(selected["stationId"]), "name": selected["name"][:80], "selectedAt": selected_at}
    if s.get("lastSlots"):
        out["lastSlots"] = _db_slots(s["lastSlots"])
    if s.get("pendingSlots"):
        out["pendingSlots"] = _db_pending(s["pendingSlots"])
    if s.get("pendingBooking"):
        out["pendingBooking"] = dict(s["pendingBooking"])
    return out
