"""
The date and time a message books, read by fixed rules. Pure functions: no model, no I/O. Only one exact time counts:
"after 5", "morning" or a range are for looking at slots, not for booking one.
"""

from datetime import date, timedelta

from src.shared.utils.js import rx

from .intent import action_request, classify_message, session_status_question
from .time_window import time_window

_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
# "januwary", "janurary" and "febuary" are common slips, and still name a month.
_MONTH = r"(jan(?:[a-z]*r?y)?|feb(?:[a-z]*ry)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)"
_ISO = rx(r"\b(\d{4})-(\d{2})-(\d{2})\b")
_DAY_MONTH = rx(rf"\b(\d{{1,2}})(?:st|nd|rd|th)?\s+(?:of\s+)?{_MONTH}\b")
_MONTH_DAY = rx(rf"\b{_MONTH}\s+(\d{{1,2}})(?:st|nd|rd|th)?\b")
_RELATIVE = rx(r"\b(day after tomorrow|tomorrow|today|tonight)\b")
# One clock time: "5pm", "5:00 pm", "17:00", or "at 5".
_TIME = rx(r"\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)(?![a-z])|\b([01]?\d|2[0-3]):([0-5]\d)\b|\bat\s+(\d{1,2})\b(?![-/:]|\s*(?:%|km|kw|percent|a\.?m|p\.?m))")
# Looking, not booking: a window of times.
_WINDOW = rx(r"\b(?:after|before|between|until|till|onwards|or later|around|about)\b")
_NOT_BOOKING = rx(r"\b(?:don'?t|do not|never|no need to|not)\b[^.?!]*\bbook|\bcancel|\bwalk[- ]?in|\bmy\s+bookings?\b")


def asks_something_else(text: str) -> bool:
    """A message that must never book, however many dates and times it names."""
    return bool(_NOT_BOOKING.search(text) or action_request(text) or session_status_question(text) or classify_message(text) == "refuse_scope")


# The driver means the station chosen on the map: "that one", "here", "yes", "selected".
_THAT_ONE = rx(r"\b(?:this|that|here|selected|yes|yeah|yep|ok|okay|done|book it)\b")


def points_at_selection(text: str) -> bool:
    return bool(_THAT_ONE.search(text))


def without_when(text: str) -> str:
    """The message without its date and time, so "3rd January" is never read as the third station."""
    for pattern in (_ISO, _DAY_MONTH, _MONTH_DAY, _TIME, _RELATIVE):
        text = pattern.sub(" ", text)
    return text


def read_date(text: str, today: date) -> str | None:
    """YYYY-MM-DD, or None. A day and month without a year means the next one to come."""
    if found := _ISO.search(text):
        try:
            return date(int(found[1]), int(found[2]), int(found[3])).isoformat()
        except ValueError:
            return None
    if found := _RELATIVE.search(text):
        word = found[1].lower()
        return (today + timedelta(days=2 if word.startswith("day after") else 1 if word == "tomorrow" else 0)).isoformat()
    day_first, month_first = _DAY_MONTH.search(text), _MONTH_DAY.search(text)
    if not day_first and not month_first:
        return None
    day = int(day_first[1] if day_first else month_first[2])  # type: ignore[index]
    month = _MONTHS.index((day_first[2] if day_first else month_first[1])[:3].lower()) + 1  # type: ignore[index]
    try:
        named = date(today.year, month, day)
        return (named if named >= today else date(today.year + 1, month, day)).isoformat()
    except ValueError:
        return None


def read_time(text: str) -> int | str | None:
    """Minutes after midnight, "unclear" for an hour without am or pm, or None when no one exact time is named."""
    if _WINDOW.search(text):
        return None
    # The date comes out first: in "at 5 January at 5pm" the first "at 5" is not a time.
    for pattern in (_ISO, _DAY_MONTH, _MONTH_DAY):
        text = pattern.sub(" ", text)
    times = [m for m in _TIME.finditer(text)]
    if len(times) != 1:
        return None
    m = times[0]
    if m[3]:
        hour, minute = int(m[1]), int(m[2] or 0)
        if not 1 <= hour <= 12 or minute > 59:
            return None
        return (hour % 12 + (12 if m[3][0].lower() == "p" else 0)) * 60 + minute
    if m[4] is not None:
        hour, minute = int(m[4]), int(m[5])
        if hour > 12 or m[4].startswith("0") or hour == 0:
            return hour * 60 + minute
        text_time = f"at {hour}:{minute:02d}"
    else:
        hour, minute = int(m[6]), 0
        if hour > 23:
            return None
        if hour > 12:
            return hour * 60
        text_time = f"at {hour}"
    # "at 6 in the evening" says which half of the day; a bare "at 6" does not.
    reading = time_window(f"{text_time} {_TIME.sub(' ', text)}")
    return reading["covers"] if isinstance(reading, dict) and "covers" in reading else "unclear"
