"""
Fixed-wording replies built only from structured tool results. Every price, distance, power, time and availability
statement in a reply comes from here. Also the short digests the model reads (no ids, no figures).
"""

from typing import Any

from src.shared.utils.js import num

from .cards import shown_stations
from .format import calendar_day, clean, clock, km, kw, rupees_per_kwh
from .results import ExecutedTool
from .session_status_wording import SESSION_TEMPLATES, session_status_digest, session_status_reply

TEMPLATES = {
    "CAPABILITIES": "I can find and compare charging stations for your car, check their chargers, and show free booking slots. I can't book, approve, start charging or take payments. A booking request is only sent when you review it and press Approve on the booking card yourself, and the station owner still needs to confirm it. A walk-in request is only sent when you press Approve on the walk-in card: the owner then has to accept it and choose the charger, no booking fee is taken, approving doesn't start charging, and you pay for the energy you actually use after charging.",
    # A typed "yes", "book it", "confirm", "no" or "cancel" while a booking request is waiting. Nothing changes.
    "USE_ACTION_CARD": "Typing a reply doesn't approve or reject a booking request. Use Approve or Reject on the booking card.",
    "ACTION_IN_PROGRESS": "Your booking request is still being processed. The booking card shows its current status; typing a reply doesn't change it.",
    "RETRY_FAILED": 'I couldn\'t work out how to look that up. Could you say it another way? For example: "find the cheapest charger near me".',
    "LIMIT_REACHED": "That needed more steps than I'm allowed in one go, so here is what I found so far.",
    "NOTHING_FOUND_IN_LIMIT": "I couldn't finish that in one go. Could you ask for one thing at a time?",
    "WORDING_UNAVAILABLE": "Here's what I found.",
    "AVAILABILITY_BASIS": "Availability comes from the owner's status and EV Spot's own records, not live charger data.",
    # Used instead of any reply part that would expose internal details.
    "GENERIC_ERROR": "Something went wrong looking that up. Please try again.",
    "OUT_OF_SCOPE": "I can only help with your own charging: your car, stations near you, their chargers and free booking slots. I can't show other drivers' information or change how I work.",
    "GREETING": "Hello! I can find charging stations for your car, check their chargers and show free booking slots. What would you like to do?",
    "THANKS": "You're welcome! Let me know if you need anything else for your charging.",
    # Requests for something the assistant cannot do: where the driver does it in the app.
    "HOW_TO_EDIT_FAVORITES": "I can't change your favorites from chat. Open the station on the map, then choose Add to favorites or Remove from favorites.",
    "HOW_TO_PAY": "I can't make payments from chat. For energy you owe for, use the Pay button on that booking in Profile, under My bookings, or on that walk-in. This message doesn't make a payment.",
    "HOW_TO_REFUND": "I can't issue refunds from chat. When a booking is cancelled free of charge, the booking fee goes back to your wallet by itself; a late cancellation is decided by the station. Your wallet in Profile shows what has come back.",
    "HOW_TO_CANCEL_BOOKING": "I can't cancel a booking from chat. Open Profile, then My bookings: press Cancel booking. This works until the station confirms it; after that only the station can cancel. The booking fee is refunded only if you cancel at least 2 hours before the slot. Your booking stays as it is until you do.",
    "HOW_TO_START_CHARGING": "I can't start charging from chat. The station starts the session: for a booking, at your slot; for a walk-in, after the owner accepts your request and chooses a charger.",
    "HOW_TO_STOP_CHARGING": "I can't stop charging from chat. Ask the station to finish your session; you then pay for the energy you actually used in the app. To stop safely at the charger, follow the station's instructions.",
    "HOW_TO_USE_WALLET": "I can't see or change your wallet from chat. Open Profile, then Wallet, to check your balance, add money and see your payments. This message doesn't change it.",
    # Asked before any slots are read, when what the driver meant can't be told for certain.
    "AM_OR_PM": 'Do you mean am or pm? Reply "am" or "pm", and I\'ll list the slots.',
    "WHAT_TIME": 'I can\'t tell what time you mean. Give me a time with am or pm, or say "any time" to see the whole day.',
    "WHICH_C": 'Do you mean a charger at the station, or your car? Reply "charger" to see only that charger, or "my car" to see all chargers.',
    "PAYMENT_METHODS": "You pay the booking fee and for energy from your EV Spot wallet; the app doesn't take UPI or cards for them directly. Open Profile, then Wallet, to see your balance and whether you can add money there. This message doesn't make a payment.",
    "TIMED_OUT": "That took too long, so I stopped. Please try again.",
    "LIST_REPLACED": "This list replaces the one I showed earlier; station numbers now refer to this list.",
}

# Tool errors whose message is about the implementation, not the driver's request. Never shown as they are.
_INTERNAL_ERROR_CODES = {"UNKNOWN_TOOL", "INVALID_ARGUMENTS", "INTERNAL"}


def _availability_phrase(s: dict[str, Any]) -> str:
    """Built from the underlying facts (the owner's status, the free fitting chargers), not from a summary flag."""
    status = s.get("ownerReportedStatus")
    if status and status != "available":
        return f"owner reports {status}"
    free = s.get("recordedFreeCompatibleChargers")
    if status == "available" and free is not None and free > 0:
        return f"likely has a free charger (owner says available; {free} fitting charger{'' if free == 1 else 's'} with no session or booking recorded)"
    if status == "available" and free == 0:
        return "every fitting charger has a session or booking recorded now"
    return "availability not known"


def _station_line(s: dict[str, Any]) -> str:
    parts: list[str] = []
    if s.get("straightLineKm") is not None:
        parts.append(f"{km(s['straightLineKm'])} away in a straight line")
    route = s.get("drivingRoute")
    if route:
        parts.append(f"about {num(route['durationMinutes'])} min ({km(route['distanceKm'])}) by road")
    if s.get("tariffPaisePerKwh") is not None:
        parts.append(rupees_per_kwh(s["tariffPaisePerKwh"]))
    power = s.get("maxCompatiblePowerKw")
    parts.append(f"up to {kw(power)}" if power is not None else "charger power not stated")
    parts.append(_availability_phrase(s))
    position = f"{s['position']}. " if s.get("position") is not None else ""
    return f"{position}{clean(s['name'])} — {'; '.join(parts)}."


def _find_heading(d: dict[str, Any]) -> str:
    basis = d.get("basis") or {}
    what = {"nearest": "Nearest", "cheapest": "Cheapest", "fastest": "Fastest"}[basis.get("sortBy", "nearest")]
    filters: list[str] = []
    if basis.get("onlyLikelyAvailable"):
        filters.append("likely to have a free charger now")
    if basis.get("maxDistanceKm"):
        filters.append(f"within {km(basis['maxDistanceKm'])}")
    if basis.get("minPowerKw"):
        filters.append(f"with {kw(basis['minPowerKw'])} or more")
    car = f" for your {clean(d['vehicle']['nickname'], 40)}" if d.get("vehicle") else ""
    narrowed = f" ({', '.join(filters)})" if filters else ""
    if basis.get("favoritesOnly"):
        return f"Your favorite stations{car}{narrowed}:"
    return f"{what} compatible stations{car}{narrowed}:"


def _find_reply(d: dict[str, Any]) -> str:
    lines = [f"Left out {clean(s['name'], 60)}: its owner declined a booking you made in this chat." for s in d.get("declined") or []]
    shown = shown_stations(d)
    if d["stations"]:
        lines += [_find_heading(d), *map(_station_line, shown)]
    else:
        lines += [clean(r, 400) for r in (d.get("unmet") or {}).get("reasons", [])]
        if shown:
            lines += ["Closest alternatives:", *map(_station_line, shown)]
    if shown:
        if d["searchScope"].get("truncated") or (d.get("basis") or {}).get("favoritesOnly"):
            lines.append(clean(d["searchScope"]["note"], 400))
        lines.append(TEMPLATES["AVAILABILITY_BASIS"])
    return "\n".join(lines)


_OCCUPANCY = {
    "free": "no session or booking recorded",
    "walk_in_session": "in use (walk-in session)",
    "booking_in_progress": "in use (booked session)",
    "booking_slot_now": "reserved (a booked slot is running now)",
}


def _charger_line(c: dict[str, Any]) -> str:
    power = f" {kw(c['powerKw'])}" if c.get("powerKw") is not None else ""
    key = c.get("occupancyReason") or c["recordedOccupancy"]
    fit = " (doesn't fit your car)" if c.get("compatibleWithCar") is False else ""
    return f"C{c['chargerIndex'] + 1} {c['connectorType']}{power}: {_OCCUPANCY.get(key, c['recordedOccupancy'])}{fit}"


def _availability_reply(d: dict[str, Any]) -> str:
    lines = [f"{clean(s['name'])} (owner reports {s['ownerReportedStatus']}): {'; '.join(map(_charger_line, s['chargers']))}." for s in d["stations"]]
    gone = len(d["unavailableStationIds"])
    if gone:
        lines.append(f"{'One station' if gone == 1 else f'{gone} stations'} can't be used right now.")
    lines.append(TEMPLATES["AVAILABILITY_BASIS"])
    return "\n".join(lines)


def _slots_reply(d: dict[str, Any], name: str | None, charger_index: int | None) -> str:
    only = f", charger C{charger_index + 1} only" if charger_index is not None else ""
    when = f", {d['timeFilter']}" if d.get("timeFilter") else ""
    where = f" at {clean(name)}" if name else ""
    lines = [f"Free one-hour slots{where} on {calendar_day(d['date'])}{only}{when} (station's local time):"]
    for c in d["chargers"]:
        power = f", {kw(c['powerKw'])}" if c.get("powerKw") is not None else ""
        label = f"C{c['chargerIndex'] + 1} ({c['connectorType']}{power})"
        if c["slots"]:
            lines.append(f"{label}: {', '.join(clock(s['startsAt'], d['timeZone']) for s in c['slots'])}")
        else:
            lines.append(f"{label}: no free slots {'in that time' if d.get('timeFilter') else 'that day'}")
    lines.append("Slots can be taken at any moment; booking checks again before anything is charged.")
    return "\n".join(lines)


def _compare_reply(d: dict[str, Any]) -> str:
    def name_of(station_id: str | None) -> str:
        return clean(next((s.get("name") or "" for s in d["stations"] if s["stationId"] == station_id), "")) if station_id else ""

    lines = [_station_line(s) if s.get("comparable") else f"{clean(s.get('name') or 'A station')}: {clean(s.get('note') or '', 200)}" for s in d["stations"]]
    best = d["best"]
    parts = [f"{label}: {name_of(best[key])}." for key, label in (("nearest", "Nearest"), ("cheapest", "Cheapest"), ("fastest", "Fastest")) if best[key]]
    likely = best["nearestLikelyAvailable"]
    parts.append(f"Nearest likely to have a free charger: {name_of(likely) if likely else 'none of these'}.")
    lines += [f"{' '.join(parts)} (Among the compared stations only.)", TEMPLATES["AVAILABILITY_BASIS"]]
    return "\n".join(lines)


def _vehicle_reply(d: dict[str, Any]) -> str:
    v = d["vehicle"]
    registration = f" ({clean(v['registrationNumber'], 20)})" if v.get("registrationNumber") else ""
    battery = f", {num(v['batteryKwh'])} kWh battery" if v.get("batteryKwh") is not None else ""
    return f"Your selected car is {clean(v['nickname'], 40)}{registration}: {v['connectorType']} connector{battery}. EV Spot doesn't record its make, model or maximum charging power."


def reply_for(e: ExecutedTool) -> str:
    """The reply text for one executed tool. Errors use their own message, written here or by the EV Spot API."""
    error = e.error or {}
    # A status that could not be read is never guessed at: the driver is told it cannot be verified.
    if not e.ok and e.tool == "get_session_status" and error.get("code") != "SESSION_EXPIRED":
        return SESSION_TEMPLATES["UNVERIFIED"]
    if not e.ok:
        if error.get("code", "") in _INTERNAL_ERROR_CODES or not error.get("message"):
            return TEMPLATES["GENERIC_ERROR"]
        return clean(error["message"], 400)
    if e.tool == "get_selected_vehicle":
        return _vehicle_reply(e.data)
    if e.tool == "find_compatible_stations":
        return _find_reply(e.data) + (f"\n{TEMPLATES['LIST_REPLACED']}" if e.replaced_earlier_list else "")
    if e.tool == "get_charger_availability":
        return _availability_reply(e.data)
    if e.tool == "get_booking_slots":
        return _slots_reply(e.data, e.station_names.get(e.data["stationId"]), e.args.get("chargerIndex"))
    if e.tool == "compare_stations":
        return _compare_reply(e.data)
    if e.tool == "get_session_status":
        return session_status_reply(e.data)
    return ""


def digest_for(e: ExecutedTool) -> str:
    """What the model reads after a tool ran: what happened and what the driver now sees, without ids or figures."""
    if e.ok and e.tool == "get_session_status":
        return session_status_digest(e.data)
    if not e.ok:
        error = e.error or {}
        return f"Tool error {error.get('code')}: {clean(error.get('message') or '', 300)}"
    d = e.data
    if e.tool == "get_selected_vehicle":
        return f"The driver's selected car is {clean(d['vehicle']['nickname'], 40)} with a {d['vehicle']['connectorType']} connector. The app shows the details."
    if e.tool == "find_compatible_stations":
        shown = shown_stations(d)
        if not shown:
            return "No compatible station was found. The app shows why."
        kind = "matching stations" if d["stations"] else "closest alternatives (nothing matched every preference)"
        numbered = "; ".join(f"{s['position']}. {clean(s['name'])}" for s in shown)
        return f"The app now shows {len(shown)} {kind}, numbered: {numbered}. Refer to them by number."
    if e.tool == "get_charger_availability":
        names = "; ".join(clean(s["name"]) for s in d["stations"]) or "no usable station"
        return f"The app now shows the chargers of: {names}."
    if e.tool == "get_booking_slots":
        any_free = any(c["slots"] for c in d["chargers"])
        name = e.station_names.get(d["stationId"])
        at = f" at {clean(name)}" if name else ""
        return f"The app now shows {'the free slots' if any_free else 'that there are no free slots'} on {d['date']}{at}."
    if e.tool == "compare_stations":
        return "The app now shows the comparison."
    return "Done."
