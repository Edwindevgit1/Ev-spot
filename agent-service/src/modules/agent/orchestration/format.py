"""Formatting of server-provided values for replies. Formats only; never computes a fact."""

import unicodedata
from datetime import date
from zoneinfo import ZoneInfo

from src.shared.utils.js import num, parse_date, rx, to_fixed

_WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"]
_SPACES = rx(r"\s+")


def rupees_per_kwh(paise: float) -> str:
    return f"₹{to_fixed(paise / 100, 2)}/kWh"


def km(value: float) -> str:
    return f"{num(value)} km"


def kw(value: float) -> str:
    return f"{num(value)} kW"


def time_text(minute_of_day_value: int) -> str:
    """ "6:00 pm": the one way a slot list writes a time, in its heading and in its slots, as the app's cards do."""
    h = (minute_of_day_value // 60) % 24
    return f"{h % 12 or 12}:{minute_of_day_value % 60:02d} {'am' if h < 12 else 'pm'}"


def minute_of_day(iso_text: str, time_zone: str) -> int:
    """Minutes after midnight of an instant, in a time zone (the zone name comes with every slot answer)."""
    instant = parse_date(iso_text)
    if instant is None:
        raise ValueError("Invalid time value")
    local = instant.astimezone(ZoneInfo(time_zone))
    return local.hour * 60 + local.minute


def clock(iso_text: str, time_zone: str) -> str:
    """A slot time as the EV Spot server's time zone shows it."""
    return time_text(minute_of_day(iso_text, time_zone))


def calendar_day(ymd: str) -> str:
    """ "2026-12-11" -> "Fri, 11 Dec 2026". A calendar date, so it is formatted as such, not as an instant."""
    d = date.fromisoformat(ymd)
    return f"{_WEEKDAYS[d.weekday()]}, {d.day} {MONTHS[d.month - 1]} {d.year}"


def clean(text: str, limit: int = 80) -> str:
    """Text that came from the server but is shown or sent to the model: control characters removed, length capped."""
    without_controls = "".join(" " if unicodedata.category(c) == "Cc" else c for c in text)
    t = _SPACES.sub(" ", without_controls).strip()
    return f"{t[: limit - 1]}…" if len(t) > limit else t
