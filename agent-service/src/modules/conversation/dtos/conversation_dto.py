"""
What the web app is sent. `state.resultsExpiresAt` is when the latest station list stops being usable for "the second one"
(resultsAt plus the limit the reference check applies); null when there is no list.
"""

from datetime import timedelta
from typing import Any

from src.modules.agent.orchestration.references import RESULTS_MAX_AGE_MS
from src.shared.utils.js import iso


def to_conversation_dto(c: dict[str, Any]) -> dict[str, Any]:
    state = c.get("state") or {}
    results = state.get("lastResults") or []
    listed_at = state.get("lastResultsAt")
    selected = state.get("selectedStation")
    return {
        "id": str(c["_id"]),
        "title": c["title"],
        "status": c["status"],
        "messageCount": c["messageCount"],
        "createdAt": iso(c["createdAt"]),
        "lastMessageAt": iso(c["lastMessageAt"]),
        "state": {
            "resultsCount": len(results),
            **({"resultsAt": iso(listed_at)} if listed_at else {}),
            "resultsExpiresAt": iso(listed_at + timedelta(milliseconds=RESULTS_MAX_AGE_MS)) if results and listed_at else None,
            **({"selectedStation": {"stationId": str(selected["stationId"]), "name": selected["name"]}} if selected else {}),
        },
    }


def to_message_dto(m: dict[str, Any]) -> dict[str, Any]:
    out = {"id": str(m["_id"]), "role": m["role"], "text": m["text"], "createdAt": iso(m["createdAt"])}
    if m["role"] == "user":
        out["inputMode"] = m.get("inputMode") or "text"
        if m.get("status"):
            out["status"] = m["status"]
    else:
        out["cards"] = m.get("cards") or []
    return out
