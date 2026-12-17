"""
Fixed wording for a booking the station turned down after the driver sent it through the agent. Built only from what
EV Spot returned: the station, the time, the owner's own words and the refund. Nothing is booked, changed or refunded here.
"""

from typing import Any

from src.modules.evspot.booking_decision import owner_decision_of, owner_reason_of
from src.shared.utils.js import to_fixed

from .format import clean
from .session_status_wording import instant_ist

REJECTION_OPTIONS = "You can choose another time at this station: tell me a day and time (for example 'tomorrow evening') and I'll look for free slots. Or you can find another charging station that fits your car: ask me for stations near you."


def owner_decision_notice(b: dict[str, Any]) -> str | None:
    """The notice for a booking the station rejected or cancelled, or None when the driver is not owed one."""
    decision = owner_decision_of(b)
    if not decision:
        return None
    when = instant_ist(b["startsAt"])
    reference = f" ({clean(b['reference'], 24)})" if b.get("reference") else ""
    verb = "rejected" if decision == "station_rejected" else "cancelled"
    lines = [f"The station owner {verb} your booking at {clean(b['stationName'], 60)}{f' for {when}' if when else ''}{reference}."]
    reason = clean(owner_reason_of(b), 300).strip()
    if reason:
        lines.append(f'Their reason: "{reason}"')
    if b["refundedPaise"] > 0:
        lines.append(f"₹{to_fixed(b['refundedPaise'] / 100, 2)} has been refunded to your wallet.")
    lines.append(REJECTION_OPTIONS)
    return "\n".join(lines)
