"""
Whether the station, not the driver, turned a booking down, and what it said. EV Spot has no field for who cancelled: the
server writes "Cancelled by the station: <reason>" when the station does. That prefix is the only thing that tells.
"""

from typing import Any

STATION_CANCEL_PREFIX = "Cancelled by the station:"


def owner_decision_of(b: dict[str, Any]) -> str | None:
    """ "station_rejected", "station_cancelled", or None (the driver's own cancellation, or still open)."""
    if b["status"] == "rejected":
        return "station_rejected"
    if b["status"] == "cancelled" and (b.get("statusNote") or "").startswith(STATION_CANCEL_PREFIX):
        return "station_cancelled"
    return None


def owner_reason_of(b: dict[str, Any]) -> str:
    """The station's own words, without the server's prefix. Empty when it gave none."""
    note = b.get("statusNote") or ""
    return (note[len(STATION_CANCEL_PREFIX) :] if owner_decision_of(b) == "station_cancelled" else note).strip()
