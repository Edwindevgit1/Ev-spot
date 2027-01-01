"""
The time of day a driver asks slots for ("after 6 pm", "tomorrow morning", "between 4 and 6"). EV Spot lists a day's free
slots; this narrows that list by each slot's start time, in the station's own time zone. Pure functions: no model, no I/O.

A window is a dict of minutes after midnight, station time: a slot is kept if it starts at or after "from", before "to",
and runs over "covers". A reading is a window, "all" (the whole day), {"unclear": "meridiem" | "vague"}, or None.
"""

from typing import Any

from src.shared.utils.js import parse_date, rx

from .format import minute_of_day, time_text

_CLOCK = r"(\d{1,2})(?::(\d{2}))?(?:\s*(a\.?m\.?|p\.?m\.?)(?![a-z]))?"
# A number that is something else: a distance, a power, a duration, a count, a percentage, a date.
_NOT_A_TIME = r"(?![\d:]|\s*(?:%|(?:percent|km|kms|kw|kwh|min|mins|minutes?|hours?|hrs?|days?|stations?|chargers?|rupees?|rs|st|nd|rd|th)\b)|[-/]\d)"
_NAMED = r"(noon|midday|midnight)"
_POINT = rf"(?:{_CLOCK}{_NOT_A_TIME}|{_NAMED})"

_RANGE = rx(rf"\b(?:between|from)\s+{_CLOCK}\s*(?:and|to|-|–)\s*{_CLOCK}{_NOT_A_TIME}")
_RANGE_NOT_TIME = rx(r"\b(?:between|from)\s+\d+\s*(?:and|to|-|–)\s*\d+(?:\.\d+)?\s*(?:%|(?:percent|km|kms|kw|kwh|rupees?|stations?|chargers?|days?|hours?|minutes?)\b)")
_FROM = rx(rf"\b(?:after|from|later\s+than|past|since)\s+{_POINT}")
_ONWARDS = rx(rf"\b{_CLOCK}\s*(?:onwards?|or\s+later)\b")
_TO = rx(rf"\b(?:before|earlier\s+than|until|till|by)\s+{_POINT}")
_AT = rx(rf"\b(at|around|about)\s+{_POINT}")

_PERIODS = {
    "morning": {"to": 12 * 60},
    "afternoon": {"from": 12 * 60, "to": 17 * 60},
    "evening": {"from": 17 * 60, "to": 21 * 60},
    "night": {"from": 20 * 60},
    "tonight": {"from": 18 * 60},
}
# A part of the day named as one the driver wants, not a greeting ("good morning").
_PERIOD = rx(
    r"\b(tonight)\b|\b(?:in\s+the|this|today|tomorrow|for\s+the|(?:what|how)\s+about(?:\s+the)?|any(?:thing)?(?:\s+in\s+the)?|only(?:\s+the)?)\s+(morning|afternoon|evening|night)\b|\b(morning|afternoon|evening|night)\s+(?:slots?|ones?|time)\b|^\s*(?:and\s+)?(?:in\s+the\s+)?(morning|afternoon|evening|night)\s*[?.!]*\s*$"
)
# Asks for the whole day again.
_WHOLE_DAY = rx(r"\b(?:all\s+day|whole\s+day|entire\s+day|full\s+day|any\s*time|all\s+(?:the\s+)?(?:free\s+)?slots|all\s+times)\b")
# Times that depend on the driver's own day, or written in a way not read here: the driver is asked, never guessed for.
_EVENT = rx(
    r"\b(?:after|before|around|during|at|by|until|till|from|post)\s+(?:(?:my|the|our)\s+)?(?:work|office|school|college|class(?:es)?|shift|lunch|dinner|breakfast|supper|meeting|gym|a\s+while)\b|\b(?:after|before)\s+(?:that|then)\b(?!\s+(?:station|one|charger))|\b(?:after|before)\s+my\s+(?!booking|car\b|vehicle|battery)\w+|\b(?:after|before|when|once)\s+i(?:'m|\s+am)?\s+(?!book|pay|decide|choose)\w+|\b(?:lunch|dinner|breakfast|office|school)\s*(?:time|hours?)\b|\b(?:after|before|from|by|at|around)\s+(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b(?!\s+(?:station|one|charger|of))|\b(?:half\s+past|quarter\s+(?:past|to)|o'?clock)\b"
)
_LOOSE = rx(r"\b(?:later|soon|asap|early|late|right\s+now|in\s+(?:an?|\d+)\s+(?:hours?|minutes?|mins?|bit))\b")

_MORNING = rx(r"\bmorning\b")
_PM_WORD = rx(r"\b(?:afternoon|evening)\b")
_NIGHT = rx(r"\b(?:tonight|night)\b")
_LEADING_ZERO = rx(r"^0\d", "")


def is_unclear(reading: Any) -> bool:
    return isinstance(reading, dict) and "unclear" in reading


def _said_elsewhere(text: str, hour: int) -> str | None:
    """Am or pm as the rest of the message makes it plain ("6 in the evening"), for an hour written without it."""
    if _MORNING.search(text):
        return "am" if hour < 12 else None
    if _PM_WORD.search(text):
        return "pm"
    return "pm" if _NIGHT.search(text) and 6 <= hour < 12 else None


def _minutes(text: str, given: str | None, hour: str | None, minute: str | None, meridiem: str | None, named: str | None) -> int | str | None:
    """
    Minutes after midnight. "unclear": an hour from 1 to 12 with no am or pm, which is never assumed. 13 and over, and a
    leading zero ("06:00"), are the 24-hour clock. None: not a time at all.
    """
    if named:
        return 0 if named.lower() == "midnight" else 12 * 60
    h = int(hour)  # type: ignore[arg-type]
    m = int(minute or 0)
    if h > 23 or m > 59:
        return None
    twelve_hour = 1 <= h <= 12 and not _LEADING_ZERO.search(hour or "")
    half = meridiem[0].lower() if meridiem else None
    if half:
        if h < 1 or h > 12:
            return None
        h = (h % 12) + (12 if half == "p" else 0)
    elif twelve_hour:
        said = _said_elsewhere(text, h) or given
        if not said:
            return "unclear"
        h = (h % 12) + (12 if said == "pm" else 0)
    return h * 60 + m


def time_window(text: str, given: str | None = None) -> Any:
    """What the message says about the time of day. `given` is the driver's answer to "am or pm?"."""
    t = _RANGE_NOT_TIME.sub(" ", text)
    w: dict[str, int] = {}
    unclear = False

    def read(hour: str | None, minute: str | None, meridiem: str | None, named: str | None = None) -> int | None:
        nonlocal unclear
        v = _minutes(text, given, hour, minute, meridiem, named)
        if v == "unclear":
            unclear = True
            return None
        return v  # type: ignore[return-value]

    found = _RANGE.search(t)
    if found:
        to = read(found[4], found[5], found[6])
        # "between 4 and 6 pm": the start takes the end's am or pm, unless that would put it after the end ("11 to 2 pm").
        start = read(found[1], found[2], found[3] or found[6])
        if start is not None and to is not None and not found[3] and start >= to:
            start = read(found[1], found[2], "am")
        if start is not None and to is not None and start < to:
            w.update({"from": start, "to": to})
        t = t.replace(found[0], " ", 1)
    onwards = _ONWARDS.search(t)
    since = None if onwards else _FROM.search(t)
    if onwards:
        start = read(onwards[1], onwards[2], onwards[3])
    else:
        start = read(since[1], since[2], since[3], since[4]) if since else None
    if "from" not in w and start is not None:
        w["from"] = start
    until = _TO.search(t)
    end = read(until[1], until[2], until[3], until[4]) if until else None
    if "to" not in w and end is not None:
        w["to"] = end

    if "from" not in w and "to" not in w:
        at = _AT.search(t)
        point = read(at[2], at[3], at[4], at[5]) if at else None
        if point is not None:
            if at[1].lower() == "at":  # type: ignore[index]
                w["covers"] = point
            else:
                w.update({"from": max(0, point - 60), "to": point + 61})

    if unclear:
        return {"unclear": "meridiem"}
    if w:
        return w
    if _EVENT.search(t):
        return {"unclear": "vague"}
    period = _PERIOD.search(t)
    if period:
        return dict(_PERIODS[(period[1] or period[2] or period[3] or period[4]).lower()])
    if _WHOLE_DAY.search(t):
        return "all"
    return {"unclear": "vague"} if _LOOSE.search(t) else None


def without_time(text: str) -> str:
    """The message with its time-of-day words taken out."""
    for pattern in (_RANGE, _ONWARDS, _FROM, _TO, _AT, _EVENT, _PERIOD, _WHOLE_DAY, _LOOSE):
        text = pattern.sub(" ", text)
    return text


def window_label(w: dict[str, int]) -> str:
    """How the window is written in a reply and on the card."""
    if "covers" in w:
        return f"covering {time_text(w['covers'])}"
    if "from" in w and "to" in w:
        return f"starting from {time_text(w['from'])} and before {time_text(w['to'])}"
    return f"starting from {time_text(w['from'])}" if "from" in w else f"starting before {time_text(w['to'])}"


def within_window(data: dict[str, Any], w: dict[str, int]) -> dict[str, Any]:
    """The same slot list with only the slots inside the window, marked with the window so a reply and a card say so."""

    def keep(slot: dict[str, str]) -> bool:
        start = minute_of_day(slot["startsAt"], data["timeZone"])
        ends, starts = parse_date(slot["endsAt"]), parse_date(slot["startsAt"])
        length = (ends - starts).total_seconds() / 60 if ends and starts else 0
        return ("from" not in w or start >= w["from"]) and ("to" not in w or start < w["to"]) and ("covers" not in w or start <= w["covers"] < start + length)

    chargers = [{**c, **{k: [s for s in c[k] if keep(s)] for k in ("slots", "bookedSlots") if k in c}} for c in data["chargers"]]
    return {**data, "timeFilter": window_label(w), "chargers": chargers}
