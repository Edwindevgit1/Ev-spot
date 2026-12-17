"""
Fixed wording for the driver's payment and charging status, built only from what EV Spot returned:
  - Payment is "paid" only when EV Spot's payment status is paid. Charging never says anything about payment, or payment
    about charging.
  - Written off never mentions an amount due.
  - A value EV Spot did not send is not mentioned as zero: it is said to be unavailable or left out.
  - A status, state or source this service does not know is said to be unrecognised.
  - An estimate is called an estimate, with its real source. Delivered energy is what the owner entered.
"""

from typing import Any
from zoneinfo import ZoneInfo

from src.shared.utils.js import num, parse_date, to_fixed

from .format import MONTHS, clean, clock

SESSION_TEMPLATES = {
    "UNVERIFIED": "I can't verify your current payment or charging status right now, so I won't guess. Please try again shortly, or check the booking or walk-in in the app.",
    "NONE_ANY": "I can't see any bookings or walk-in sessions on your account.",
    "NONE_BOOKING": "I can't see any bookings on your account.",
    "NONE_WALK_IN": "I can't see any walk-in sessions on your account.",
    "BASIS": "Payment and charging details come from EV Spot's records and what the owner entered. There is no live charger data. I can only look this up: I can't take payments or control charging.",
    "PAYMENT_MISSING": "Energy payment: EV Spot didn't send a payment status, so I can't say.",
    "PAYMENT_UNKNOWN": "Energy payment: EV Spot reported a status I don't recognise, so I can't say whether it is paid.",
    "CHARGING_MISSING": "Charging: EV Spot didn't send charging details, so I can't say.",
    "CHARGING_UNKNOWN": "Charging: I can't tell the state from what EV Spot reported.",
    "CHARGING_NOT_STARTED": "Charging hasn't started.",
    "CHARGING_NOT_APPLICABLE": "Charging doesn't apply to this session.",
    "NO_DELIVERED": "Delivered energy: none recorded yet.",
}

_SESSION_STATUS = {
    "pending": "waiting for the owner to confirm",
    "confirmed": "confirmed by the owner",
    "ongoing": "in progress",
    "awaiting_payment": "waiting for the energy payment",
    "completed": "completed",
    "cancelled": "cancelled",
    "rejected": "rejected",
    "written_off": "closed by EV Spot support (written off)",
    "requested": "requested, waiting for the owner",
    "accepted": "accepted by the owner",
    "charging": "charging recorded as started",
}


def _rupees(paise: float) -> str:
    return f"₹{to_fixed(paise / 100, 2)}"


def _kwh(n: float) -> str:
    return f"{num(float(to_fixed(n, 2)))} kWh"


def _percent(n: float) -> str:
    return f"{num(float(to_fixed(n, 1)))}%"


def instant_ist(iso_text: str) -> str | None:
    """An instant as EV Spot's India time, "11 Dec, 2:05 pm": written as slot lists and cards write it."""
    instant = parse_date(iso_text)
    if instant is None:
        return None
    local = instant.astimezone(ZoneInfo("Asia/Kolkata"))
    return f"{local.day} {MONTHS[local.month - 1]}, {clock(iso_text, 'Asia/Kolkata')}"


def _at(iso_text: str | None) -> str:
    t = instant_ist(iso_text) if iso_text else None
    return f" ({t})" if t else ""


def payment_line(p: dict[str, Any] | None) -> str:
    if not p:
        return SESSION_TEMPLATES["PAYMENT_MISSING"]
    status = p["status"]
    if status == "not_due":
        return "Energy payment: nothing is due yet."
    if status == "unpaid":
        basis = " (based on the energy the owner entered)" if p["amountBasis"] == "owner_entered" else ""
        return f"Energy payment: not paid yet, {_rupees(p['amountDuePaise'])} due{basis}."
    if status == "processing":
        return f"Energy payment: being processed. EV Spot hasn't confirmed it as paid yet ({_rupees(p['amountDuePaise'])} due)."
    if status == "paid":
        return f"Energy payment: paid, {_rupees(p['amountPaidPaise'])}."
    if status == "written_off":
        closed = f" ({_rupees(p['amountWrittenOffPaise'])} was closed)" if p.get("amountWrittenOffPaise") is not None else ""
        return f"Energy payment: written off, so nothing is due{closed}. EV Spot support closed it; the reason isn't shown to me."
    return SESSION_TEMPLATES["PAYMENT_UNKNOWN"]


def _levels(e: dict[str, Any]) -> str:
    parts = []
    if e.get("startSocPercent") is not None:
        parts.append(f"start {_percent(e['startSocPercent'])}")
    if e.get("targetSocPercent") is not None:
        parts.append(f"target {_percent(e['targetSocPercent'])}")
    return f"{', '.join(parts)}; " if parts else ""


def charging_lines(c: dict[str, Any] | None) -> list[str]:
    if not c:
        return [SESSION_TEMPLATES["CHARGING_MISSING"]]
    out: list[str] = []
    state = c["state"]
    if state == "not_started":
        return [SESSION_TEMPLATES["CHARGING_NOT_STARTED"]]
    if state == "not_applicable":
        return [SESSION_TEMPLATES["CHARGING_NOT_APPLICABLE"]]
    if state == "charging":
        out.append(f"Charging is recorded as started{_at(c.get('startedAt'))}. That is the station's record, not a live charger reading.")
    elif state == "finished":
        out.append(f"Charging is recorded as finished{_at(c.get('finishedAt'))}.")
    else:
        return [SESSION_TEMPLATES["CHARGING_UNKNOWN"]]
    # An estimate and delivered energy are read only in the states where EV Spot sends them: a missing one stays missing.
    e = c.get("estimate")
    if e:
        if e["source"] == "station_reported_estimate":
            out.append(f"Estimate from the station, entered by the owner at the start: {_levels(e)}about {_kwh(e['energyKwh'])}. An estimate, not a meter reading.")
        elif e["source"] == "booking_request_estimate":
            out.append(f"Estimate from your booking request, not entered by the owner: {_levels(e)}about {_kwh(e['energyKwh'])}. An estimate, not a meter reading.")
        else:
            out.append(f"An estimate of about {_kwh(e['energyKwh'])} is recorded, but I don't recognise its source, so I can't say where it comes from.")
    if state == "finished":
        delivered = c.get("delivered")
        if not delivered:
            out.append(SESSION_TEMPLATES["NO_DELIVERED"])
        elif delivered["source"] == "owner_entered":
            out.append(f"Delivered energy: {_kwh(delivered['energyKwh'])}, as entered by the owner. Not a meter reading.")
        else:
            out.append(f"Delivered energy: {_kwh(delivered['energyKwh'])} is recorded, but I don't recognise the source, so I can't say who recorded it.")
    return out


def _headline(s: dict[str, Any]) -> str:
    if s["kind"] == "booking":
        what = f"Booking {clean(s['reference'], 24)}" if s.get("reference") else "Booking"
    else:
        what = "Walk-in"
    status = _SESSION_STATUS.get(s["status"])
    return f"{what} at {clean(s['stationName'], 60)}{f': {status}' if status else ''}."


def session_status_reply(d: dict[str, Any]) -> str:
    """Every session, one block each. Lines are separate so each can be checked on its own."""
    if not d["sessions"]:
        key = "NONE_BOOKING" if d["scope"] == "booking" else "NONE_WALK_IN" if d["scope"] == "walk-in" else "NONE_ANY"
        return SESSION_TEMPLATES[key]
    lines: list[str] = []
    for s in d["sessions"]:
        lines += [_headline(s), payment_line(s.get("payment")), *charging_lines(s.get("charging"))]
    older = d["olderNotShown"]
    if older > 0:
        lines.append(f"{older} older {'session isn' + chr(39) + 't' if older == 1 else 'sessions aren' + chr(39) + 't'} shown.")
    lines.append(SESSION_TEMPLATES["BASIS"])
    return "\n".join(lines)


def session_status_digest(d: dict[str, Any]) -> str:
    """What the model reads after the tool ran: no figures to repeat."""
    n = len(d["sessions"])
    if n == 0:
        return "The driver has no sessions of that kind. The app says so."
    return f"The app now shows the payment and charging status of {n} session{'' if n == 1 else 's'}. Do not state any of it yourself."
