"""
Short follow-ups to what was just shown ("what about tomorrow?", "any after 6 pm?", "and the third one?"). They carry no
charging word, so on their own they read as small talk; in a conversation that has something to follow up, they are not.
Pure functions over the message and this conversation's state.
"""

from datetime import datetime
from typing import Any

from src.shared.utils.js import rx, to_ms

from .intent import ALL_CHARGERS, ambiguous_charger, named_charger
from .references import RESULTS_MAX_AGE_MS, resolve_station_refs
from .time_window import is_unclear, time_window, without_time

# Thanks, greetings and goodbyes stay small talk, whatever else they contain ("thanks for that").
_SMALL_TALK = rx(
    r"^\s*(?:ok(?:ay)?[,\s]+)?(?:thanks?|thank\s+you|thx|ty|hi|hello|hey|bye|goodbye|good\s+(?:morning|afternoon|evening|night|job)|great|nice|cool|awesome|perfect|got\s+it|how\s+are\s+you)\b"
)
_FOLLOW_UP = rx(
    r"\b(?:what\s+about|how\s+about|which\s+one|other|others|another|more|them|those|these|that\s+one|instead|only|also|next|earlier|later|today|tomorrow|tonight|morning|afternoon|evening|after|before|any|first|second|third|fourth|fifth)\b|\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b|\b\d{4}-\d{2}-\d{2}\b"
)


def is_follow_up(text: str) -> bool:
    return not _SMALL_TALK.search(text) and bool(_FOLLOW_UP.search(text))


def has_context(state: dict[str, Any]) -> bool:
    return bool(state["lastResults"]) or bool(state.get("selectedStation")) or bool(state.get("lastSlots"))


_DAY = rx(r"\b(?:(?:for|on)\s+)?(today|tomorrow|tonight|\d{4}-\d{2}-\d{2})\b")
_STATION = rx(r"\b(?:(?:at|for)\s+)?(?:(?:the\s+)?(first|second|third|fourth|fifth|other)\s+(?:one|station)|(?:the\s+)?(?:number|station|no\.?)\s*(\d))\b")
_CHARGER = rx(
    r"\b(?:(?:on|at|for|only|just)\s+)?(?:(?:the\s+)?(?:first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th)\s+(?:charger|plug)|(?:charger|plug)\s*(?:(?:number|no\.?)\s*|#\s*)?\d{1,2}|c\d{1,2})\b"
)
# What else such a message may contain. Anything more makes it a question of its own, for the model.
_FILLER = rx(r"^(?:and|ok|okay|so|then|now|what|how|about|any|anything|show|me|slot|slots|free|one|ones|instead|at|on|for|in|only|just|same)$", "")
_ORDINAL = {"first": 1, "second": 2, "third": 3, "fourth": 4, "fifth": 5}
# A request worded as complete in itself ("show me slots tomorrow"): it starts clean, whatever was filtered before.
_NEW_REQUEST = rx(
    r"^\s*(?:(?:ok|okay|so|now|please|and\s+now)[,\s]+)*(?:show|list|find|get|give|check|what\s+(?:are\s+the\s+)?(?:free\s+)?slots|which\s+slots|are\s+there|is\s+there|free\s+slots|slots)\b"
)
# A message that carries on from the one before: what was chosen then (charger, time of day) still holds.
CONTINUES = rx(r"^\s*(?:(?:ok|okay|so|then)[,\s]+)?(?:(?:what|how)\s+about|and)\b|\b(?:same\s+charger|instead)\b")
_WORD_BREAK = rx(r"[^a-z0-9]+", "")


def _words(text: str) -> list[str]:
    return [w for w in _WORD_BREAK.split(text.lower()) if w]


def keeps_filters(text: str) -> bool:
    """Whether a short message about slots carries the earlier charger and time of day, not starting a new request."""
    return bool(CONTINUES.search(text)) or not _NEW_REQUEST.search(text)


def slot_follow_up(text: str) -> dict[str, Any] | None:
    """A message that only changes the day, time, charger or station of the slots last asked about: {date?, station?}."""
    found_day = _DAY.search(text)
    day = found_day[1].lower() if found_day else None
    s = _STATION.search(text)
    station: Any = None
    if s and s[1]:
        station = "other" if s[1].lower() == "other" else _ORDINAL[s[1].lower()]
    elif s and s[2]:
        station = int(s[2])
    asks = bool(day) or station is not None or time_window(text) is not None or named_charger(text) is not None or ambiguous_charger(text) is not None or bool(ALL_CHARGERS.search(text))
    if not asks:
        return None
    rest = without_time(text)
    for pattern in (_DAY, _STATION, ALL_CHARGERS, _CHARGER):
        rest = pattern.sub(" ", rest)
    if not all(_FILLER.search(w) for w in _words(rest)):
        return None
    out: dict[str, Any] = {}
    if day:
        out["date"] = "today" if day == "tonight" else day
    if station is not None:
        out["station"] = station
    return out


def _ask(n: int) -> dict[str, Any]:
    return {"clarification": {"code": "AMBIGUOUS", "message": f"Which station do you mean? Tell me its number from the list (1–{n}), or select one on the map.", "values": {"shown": n}}}


def plan_slot_follow_up(follow: dict[str, Any], state: dict[str, Any], now: datetime) -> dict[str, Any] | None:
    """
    Which slots a follow-up asks for: {stationId, name, date}, {"clarification": ...}, or None to leave it to the normal
    handling. With slots shown recently, the station and day not named are theirs.
    """
    shown = state.get("lastSlots")
    last = shown if shown and to_ms(now) - to_ms(shown["at"]) <= RESULTS_MAX_AGE_MS else None
    results = state["lastResults"]
    n = len(results)
    date = follow.get("date") or (last["date"] if last else None)
    station = follow.get("station")
    if station == "other":
        others = [r for r in results if r["stationId"] != (last or {}).get("stationId")]
        if last and n == 2 and len(others) == 1:
            return {"stationId": others[0]["stationId"], "name": others[0]["name"], "date": date}
        return _ask(n) if n else None
    if station is not None:
        # With no slots shown, naming a station could mean availability as well as slots: the model reads it.
        if not last:
            return None
        r = resolve_station_refs([station], state, now)
        return {**r["stations"][0], "date": date} if r["ok"] else {"clarification": r["clarification"]}
    if last:
        return {"stationId": last["stationId"], "name": last["name"], "date": date}
    if n == 1 and date:
        return {"stationId": results[0]["stationId"], "name": results[0]["name"], "date": date}
    return _ask(n) if n > 1 else None


# ---------- the answer to "am or pm?" or "a charger or your car?" ----------

_BARE_STATION = rx(r"^\s*(?:(?:at|the|number|station|no\.?)\s+)*(first|second|third|fourth|fifth|[1-9])(?:\s+(?:one|station))?(?:\s+please)?\W*$")
_BARE_MERIDIEM = rx(r"^\s*(?:(?:i\s+mean(?:t)?|at)\s+)?(?:\d{1,2}(?::\d{2})?\s*)?(a\.?m\.?|p\.?m\.?)(?:\s+please)?\W*$")
_BARE_PERIOD = rx(r"^\s*(?:(?:i\s+mean(?:t)?\s+)?(?:in\s+the\s+)?)(morning|afternoon|evening|night)(?:\s+please)?\W*$")
# A charger-or-car answer with nothing else in it: what a late answer must look like.
_BARE_CHARGER = rx(
    r"^\s*(?:(?:i\s+mean(?:t)?|it'?s|the|a|just|only)\s+)*(?:(?:charger|plug)(?:\s*c?\d{1,2})?|c\d{1,2}\s+(?:charger|plug)|(?:my\s+)?(?:car|vehicle)|all\s+(?:the\s+)?(?:chargers|plugs))(?:\s+please)?\W*$"
)
# A question about the driver's car ("what car am I using?") asks for something; it does not answer the question.
_ASKS_ABOUT_CAR = rx(
    r"\b(?:what|which)(?:'s|\s+is)?\s+(?:(?:kind|type|model)\s+of\s+)?(?:car|vehicle)\b|^\s*(?:(?:and|so|ok|okay)[,\s]+)*(?:what(?!\s+about)|which|is|are|does|do|did|have|has|tell\s+me|show\s+me\s+my)\b.*\b(?:car|vehicle)\b"
)
_ANSWER_FILLER = rx(r"^(?:i|mean|meant|please|the|slots?|and|ok|okay|yes|make|it|then|show|me)$", "")
_CAR_WORD = rx(r"\b(?:car|vehicle|citro[eëË]n)\b")
_CHARGER_NOUN = rx(r"\b(?:charger|plug)\b")
_SPACE = rx(r"\s+")


def slot_answer(text: str, question: dict[str, Any], late: bool = False) -> dict[str, Any] | None:
    """
    What a reply to the question says, or None when it is not an answer to it: {station}, {charger}, {meridiem} or {time}.
    `late`: other messages came after the question, so only a bare answer counts.
    """
    if question["ask"] == "station":
        found = _BARE_STATION.search(text)
        if not found:
            return None
        said = found[1].lower()
        return {"station": _ORDINAL.get(said) or int(said)}
    if question["ask"] == "charger":
        if len(_SPACE.split(text.strip())) > 8 or (late and not _BARE_CHARGER.search(text)) or _ASKS_ABOUT_CAR.search(text):
            return None
        if ALL_CHARGERS.search(text):
            return {"charger": "all"}
        if _CAR_WORD.search(text):
            return {"charger": "car"}
        n = named_charger(text)
        if n is None and _CHARGER_NOUN.search(text):
            n = question.get("charger")
        return None if n is None else {"charger": n}
    if question["ask"] == "meridiem":
        half = _BARE_MERIDIEM.search(text)
        if half:
            return {"meridiem": "am" if half[1][0].lower() == "a" else "pm"}
        period = _BARE_PERIOD.search(text)
        if period:
            return {"meridiem": "am" if period[1].lower() == "morning" else "pm"}
    said_time = time_window(text)
    if said_time is None:
        bare = _BARE_PERIOD.search(text)
        said_time = time_window(f"in the {bare[1]}") if bare else None
    if said_time is None or is_unclear(said_time):
        return None
    return {"time": said_time} if all(_ANSWER_FILLER.search(w) for w in _words(without_time(text))) else None
