"""
The model's own wording. Facts never come from it: every price, distance, power, time, availability, booking or payment
statement a driver sees is built from structured tool results (replies.py, cards.py). The model may add one short,
fact-free sentence. This check rejects any sentence that carries, or could carry, a fact. It is deliberately one-sided:
it never has to decide whether a claim is true, only whether the text makes one.
"""

import unicodedata
from typing import Any

from src.shared.utils.js import rx

# Internal details that must never reach a driver: tool names, argument names, code-like identifiers, implementation words.
_INTERNAL_WORDS = rx(
    r"\b(tools?|functions?|schemas?|arguments?|params?|parameters?|json|apis?|endpoints?|payloads?|database|mongo\w*|ollama|llm|system prompt|prompts?|tokens?|ids?|null|undefined|enum)\b"
)
# snake_case, camelCase (two or more lower-case letters first, so kW and kWh are not identifiers), calls, ids.
_IDENTIFIER = rx(r"\b[a-z][a-z0-9]*_[a-z0-9_]+\b|\b[a-z]{2,}[A-Z][A-Za-z0-9]*\b|\b[a-z_]{2,}\(|=>|\b[a-f0-9]{24}\b", "")


def internal_detail(text: str) -> str | None:
    """The internal detail found in a piece of text meant for a driver, or None."""
    found = _IDENTIFIER.search(text) or _INTERNAL_WORDS.search(text)
    return found[0] if found else None


MAX_MODEL_SENTENCE_CHARS = 240

_CLAIM_WORDS = (
    # availability and status
    "available|availability|unavailable|free|busy|occupied|offline|online|open|closed|vacant|queue|waiting|in use|"
    # price
    "price|prices|cost|costs|cheap|cheaper|cheapest|expensive|tariff|rate|fee|rupee|rupees|rs|inr|paise|"
    # distance and travel
    "near|nearer|nearest|nearby|close|closer|closest|far|distance|away|drive|km|kilometre|kilometer|mile|miles|"
    # power and speed
    "fast|faster|fastest|slow|slower|speed|power|kw|kwh|rapid|"
    # time and slots
    "slot|slots|minute|minutes|min|hour|hours|am|pm|morning|afternoon|evening|tonight|today|tomorrow|noon|"
    # bookings and payments
    "book|booked|booking|bookings|reserve|reserved|reservation|confirm|confirmed|confirmation|pending|approved|pay|paid|"
    "payment|wallet|charged|refund|refunded|cancel|cancelled|deducted|"
    # payment and charging status of a session: only the app's own wording, built from EV Spot's record, may say these
    "owe|settle|settled|squared|ready|done|all set|succeeded|success|owed|due|outstanding|unpaid|processing|written off|"
    "write-off|delivered|estimate|estimated|finished|completed|complete|successful|went through|gone through|"
    # compatibility: per station and connector, which only the app's tool-derived wording may state
    "compatible|incompatible|compatibility|supported|supports|works with|work with|fits|fitting|"
    # walk-in requests: only the app's fixed wording may say what state one is in
    "walk-in|walk-ins|walkin|walk in|accepted|accept|allocated|allocation|assigned|started|approve|approves|reject|rejected|"
    # rankings
    "best|better|worst|top|first|second|third|recommend|recommended"
)
_CLAIM = rx(r"(^|[^a-z])(" + _CLAIM_WORDS.replace(" ", r"\s+") + r")([^a-z]|$)")
_SPACES = rx(r"\s+")
_QUOTES = rx(r"""^["'“”]+|["'“”]+$""", "")
_FORMATTING = rx(r"[*#|`<>{}\[\]]|^\s*[-•]\s", "")
_LINK = rx(r"https?:|www\.")
_DIGIT = rx(r"\d")
_CURRENCY = rx("[₹$€£%]", "")


def guard_model_sentence(raw: str, station_names: list[Any]) -> dict[str, Any]:
    """{"ok": True, "text"} or {"ok": False, "reason"}."""

    def no(reason: str) -> dict[str, Any]:
        return {"ok": False, "reason": reason}

    text = "".join(" " if unicodedata.category(c) == "Cc" else c for c in raw)
    text = _QUOTES.sub("", _SPACES.sub(" ", text).strip())
    if not text:
        return no("empty")
    if len(text) > MAX_MODEL_SENTENCE_CHARS:
        return no("too_long")
    if _FORMATTING.search(text):
        return no("formatting")
    if _LINK.search(text):
        return no("link")
    if internal_detail(text):
        return no("internal_detail")
    if _DIGIT.search(text):
        return no("number")
    if _CURRENCY.search(text):
        return no("currency_or_unit")
    claim = _CLAIM.search(text)
    if claim:
        return no(f"claim:{claim[2].lower()}")
    lower = text.lower()
    # Names come from card rows, and some rows have none: ignore anything that is not a usable name.
    if any(isinstance(n, str) and len(n.strip()) >= 3 and n.strip().lower() in lower for n in station_names):
        return no("station_name")
    return {"ok": True, "text": text}
