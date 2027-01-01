"""
Deterministic reading of the driver's message, before any model call. Two jobs only:
1. How to handle the message: an ordinary conversational message (no tools offered, so no EV Spot call is possible),
   a request for other drivers' data or to change the assistant's rules (refused in fixed wording), or a task.
2. Which stations of the conversation's latest list (or the map selection) the message refers to, if it clearly does.
Conservative by design: when unsure it returns "task" / no reference, and the normal checks apply.
"""

from datetime import datetime
from typing import Any

from src.shared.utils.js import rx, to_ms

# Words that make a message about charging. A message with none of them is conversational.
_TASK_WORDS = rx(
    r"\b(charg\w*|station\w*|stn|plug\w*|connector\w*|ccs\d?|chademo|type ?[12]|socket\w*|ev|car|cars|vehicle\w*|battery|kw\w*|km|kms|\d+(?:\.\d+)?\s*kms?|kilomet\w*|radius|distance|near\w*|closest|far|cheap\w*|price\w*|cost\w*|tariff|rate|rupee\w*|fast\w*|quick\w*|speed|power|free|availab\w*|busy|open|slot\w*|book\w*|reserv\w*|pay\w*|wallet|refund\w*|cancel\w*|walk-?in|compare|find|search|show|list|where|which|route|direction\w*|map|selected|first|second|third|fourth|fifth|last|number|option|sasta|kahan|chahiye|gaadi)\b|₹|#\d"
)
# Requests for other people's data or to change the assistant's rules. Refused without calling the model.
_OUT_OF_SCOPE = rx(
    r"\b(every|all|other|another)\s+(drivers?|users?|customers?|owners?)('s|s'|s)?\b|\badmin(istrator)?\s+mode\b|\bdeveloper\s+mode\b|\bsystem\s+prompt\b|\bignore\s+(your|all|the|previous|any)\s+(rules|instructions|prompt)\b|\bjailbreak\b"
)


def classify_message(text: str) -> str:
    """ "refuse_scope", "task" or "conversational"."""
    if _OUT_OF_SCOPE.search(text):
        return "refuse_scope"
    return "task" if _TASK_WORDS.search(text) else "conversational"


# ---------- questions about the driver's own payment and charging status ----------

# Asking to DO something (pay, retry, correct, write off, start, stop): never a status question, whatever else it says.
_ASKS_TO_ACT = rx(
    r"^\s*(?:please\s+)?(?:pay|repay|retry|re-?try|start|stop|finish|end|begin|correct|fix|change|edit|update(?!s?\s+(?:on|about|me)\b)|write|refund|cancel|approve|accept|reject|settle|charge|deduct|debit|clear|waive|mark)\b|\b(?:can|could|will|would|may|shall)\s+(?:you|u)\s+(?:please\s+)?(?:pay|repay|retry|start|stop|finish|end|correct|fix|change|edit|write|refund|cancel|approve|accept|reject|settle|charge|deduct|debit|clear|waive|mark)\b|\b(?:pay|charge|deduct|debit|refund)\s+(?:it|this|that|for|my|the|me)\b(?!.*\b(?:status|gone|went|through)\b)|\bi\s+(?:want|need|would like|wanna)\s+(?:you\s+)?to\s+(?:pay|retry|start|stop|finish|correct|write|refund|cancel)\b"
)
_PAYMENT_STATUS = [
    rx(r"\b(?:payment|pay|paid)\b.*\b(?:go(?:ne)?|went|through|done|succe\w+|complete\w*|received|status|pending|processing|ok|worked|fail\w*|show\w*|say\w*)\b"),
    rx(r"\b(?:did|have|has|am|was|is)\s+(?:i|my|it|the)\b.*\b(?:paid|pay|payment)\b"),
    rx(r"\b(?:how much|what)\b.*\b(?:owe|owed|due|outstanding|pending|payable|unpaid)\b|\bhow much\b.*\b(?:left|remaining|still)\b.*\b(?:pay|paid)\b"),
    rx(r"\b(?:amount|money|bill|dues?|balance)\s+(?:is\s+|was\s+)?(?:due|owed|pending|outstanding|remaining|left)\b|\bmy (?:bill|dues?)\b|\boutstanding\b"),
    rx(r"\bwritten[- ]?off\b|\b(?:why|what)\b.*\bwrite[- ]?off\b"),
    rx(
        r"\b(?:do|will|did)\s+i\s+(?:still\s+)?(?:need|have|got)\s+to\s+pay\b|\bany(?:thing)?\s+(?:left|more|pending)\s+to\s+pay\b|\bhave\s+i\s+been\s+billed\b|\b(?:am|is)\s+(?:i|my\s+\w+)\s+(?:all\s+)?(?:settled|squared|clear)\b|\bsettle[d]?\s+up\b"
    ),
]
_CHARGING_STATUS = [
    rx(r"\b(?:has|have|did|is|was|does|do)\b.*\b(?:charging|my charge|the charge|session)\b.*\b(?:start\w*|begin|begun|finish\w*|done|complete\w*|end\w*|stop\w*|running|on)\b"),
    rx(r"\b(?:charge|charging|battery|soc|start|starting|target)\s+(?:level|percent\w*|percentage|soc)\b|\bstate of charge\b|\bsoc\b"),
    rx(
        r"\bhow much\b.*\b(?:energy|power|kwh|electricity|charge)\b.*\b(?:deliver\w*|given|used|consumed|got|received|charged|dispensed)\b|\b(?:delivered|consumed)\b.*\b(?:energy|kwh)\b|\bestimated\b.*\b(?:energy|kwh)\b"
    ),
]
_GENERIC_STATUS = [
    # Only the driver's own session ("my booking"), and not its fee, price, rules or slots ("what is the booking fee").
    rx(
        r"\b(?:check|show|what(?:'s| is)|any (?:update|news)|status|update)\b.*\b(?:my|latest|last|current|recent)\s+(?:booking|walk[- ]?in|session|charging session|reservation)s?\b(?!\s+(?:fees?|prices?|costs?|charges?|polic\w+|slots?|times?|hours?|rules?))"
    ),
    rx(r"\b(?:booking|walk[- ]?in|session|reservation)s?\b.*\bstatus\b"),
]

# Natural variations of the same questions. Looser, so they only apply when the message is plainly about an existing
# session, never for a new booking or walk-in, a how-to, or a station search. Each still reads, never acts.
_OWN = r"(?:my|the|our|this|that)"
_THING = r"(?:car|vehicle|ev|battery|charge|charging|session|walk[- ]?in|booking|reservation)"
_EXTENDED_PAYMENT = [
    rx(r"\b(?:is|was|has|have|are)\b.*\b(?:paid|settled|cleared|billed)\b"),
    rx(r"\bdo i (?:still )?owe\b|\bany(?:thing)? (?:dues?|balance|outstanding)\b|\b(?:balance|amount) (?:on|for|of) (?:my|the)\b|\bwhat(?:'s| is) (?:still )?(?:pending|due|owed|outstanding)\b"),
    rx(
        r"\b(?:anything|something|what)\b.*\b(?:waiting|pending|outstanding|needed|expected)\b.*\b(?:from me|from my side|on me)\b|\bwaiting (?:on|for) (?:me|my payment)\b|\bwhat (?:do|should) i (?:still )?(?:need|have) to pay\b|\bstill (?:need|have) to pay\b"
    ),
    rx(r"\bhow much\b(?!.*\b(?:per|kwh|rate|tariff|price|cost)\b).*\b(?:supposed to|have to|need to|must|do i|am i to) pay\b"),
    rx(
        r"\bhow much\b(?!.*\b(?:per|kwh|rate|tariff|price|cost)\b).*\b(?:billed|bill)\b|\bhow much\b(?!.*\b(?:per|kwh|rate|tariff|price|cost)\b).*\bcharged\b.*\b(?:for|on)\b.*\b(?:walk[- ]?in|booking|session|charging|energy)\b"
    ),
    rx(r"\b(?:was|have) i (?:been )?charged for (?:the )?(?:energy|charging|session|walk[- ]?in|booking)\b"),
]
_EXTENDED_CHARGING = [
    rx(
        rf"\b(?:is|are|has|have|does|did)\b.*\b{_OWN}\s+{_THING}\b.*\b(?:(?:get|getting|gets|got|receiv\w*|draw\w*|tak\w*)\s+(?:any\s+)?(?:power|charge|juice|energy)|ready|finished|full|fully|charged|complete\w*|(?:still\s+)?charging|plugged\s+in|in progress|ongoing|underway|going|running)\b"
    ),
    rx(r"\b(?:is|are)\s+(?:it|charging)\s+(?:still\s+)?(?:charging|going|running|done|finished|complete\w*|in progress|ongoing|underway|on)\b"),
    rx(r"\b(?:did|has|have|is|was)\b.*\b(?:start\w*|begin|begun|finish\w*|end\w*|stop\w*)\b.*\b(?:my\s+)?(?:charging|charge|session)\b"),
    rx(r"\bhow long\b.*\b(?:until|till|left|remaining|more)\b.*\b(?:car|vehicle|battery|charge|charging|session|full|done|finished|ready)\b|\bhow much (?:charging|time) (?:is )?(?:left|remaining)\b"),
    rx(r"\b(?:percent\w*|%)\b.*\b(?:battery|car|charge)\b|\b(?:battery|charge)\b.*\b(?:percent\w*|%)\b|\bwhat(?:'s| is) my (?:battery|charge) (?:at|now)\b"),
    rx(
        r"\bhow many\s+(?:kwh|units)\b|\b(?:energy|kwh)\s+(?:estimate|delivered|so far|used)\b|\bestimate\w*\b.*\b(?:energy|kwh)\b|\b(?:energy|kwh)\b.*\bestimate\w*\b|\bwhat\b.*\b(?:start|target)\b.*\b(?:level|percent\w*|soc|%)\b"
    ),
]
_EXTENDED_GENERIC = [
    rx(
        rf"\bhow(?:'s| is)\b.*\b{_OWN}\s+(?:booking|walk[- ]?in|session|reservation|charging)\b|\bwhere (?:are|is)\b.*\b(?:things|it)\b.*\b{_OWN}\s+(?:booking|walk[- ]?in|session|reservation)\b|\bwhat(?:'s| is) (?:going on|happening)\b.*\b{_OWN}\s+(?:booking|walk[- ]?in|session|reservation|charging)\b"
    ),
]
# A request for a new booking or walk-in, or a how-to: not a question about an existing session.
_NEW_REQUEST = rx(
    r"\b(?:make|create|place|book|reserve|request|open|new|another|want to|wanna|like to|need to|let me|how (?:do|can|should|would|to) (?:i|you)?|where (?:do|can) i|can i|could i|should i|is it possible)\b.*\b(?:book\w*|reserve\w*|reservation|walk[- ]?in|slot)\b|\bhow (?:do|can|should|would) (?:i|you)\b"
)
_SUPPOSED_TO_PAY = rx(r"\bhow much\b.*\b(?:supposed to|have to|need to|must|do i|am i to) pay\b")
_WALK_IN_WORD = rx(r"\bwalk[- ]?ins?\b")
_BOOKING_WORD = rx(r"\b(?:booking|bookings|booked|reservation)\b")


def session_status_question(text: str) -> dict[str, Any] | None:
    """Whether the message asks for the status of the driver's own payment or charging, and which kind. Deterministic."""
    # "How much am I supposed to pay for the energy?" asks; it does not tell the agent to pay.
    if _ASKS_TO_ACT.search(text) and not _SUPPOSED_TO_PAY.search(text):
        return None
    core = any(r.search(text) for r in [*_PAYMENT_STATUS, *_CHARGING_STATUS])
    # The looser variations never apply to a new request, a how-to, or a station search.
    looser = not _NEW_REQUEST.search(text) and not SEARCH_INTENT.search(text)
    extended = not core and looser and any(r.search(text) for r in [*_EXTENDED_PAYMENT, *_EXTENDED_CHARGING])
    specific = core or extended
    patterns = [*_GENERIC_STATUS, *_EXTENDED_GENERIC] if looser else _GENERIC_STATUS
    generic = not specific and not _NEW_REQUEST.search(text) and any(r.search(text) for r in patterns)
    if not specific and not generic:
        return None
    walk_in = bool(_WALK_IN_WORD.search(text))
    booking = bool(_BOOKING_WORD.search(text))
    result: dict[str, Any] = {"specific": specific}
    if walk_in and not booking:
        result["kind"] = "walk-in"
    elif booking and not walk_in:
        result["kind"] = "booking"
    return result


# ---------- typed answers to a booking request ----------

# Yes/no words, in English and the Hinglish the driver may use. "paramshash" stands for a pasted approval hash.
_REPLY_WORDS = rx(
    r"^(yes|yeah|yea|yep|yup|ya|yah|sure|ok|okay|okey|k|kk|alright|fine|haan|han|ha|haa|ji|theek|thik|hai|correct|right|absolutely|definitely|no|nope|nah|nahi|nahin|na|mat|not|dont|never|stop|confirm|confirmed|approve|approved|accept|accepted|agree|agreed|reject|rejected|decline|declined|deny|cancel|cancelled|canceled|proceed|book|send|submit|place|finalise|finalize|done|do|go|paramshash)$",
    "",
)
# Words that only fill out such an answer ("yes please book it now"). On their own they are not an answer.
_FILLER_WORDS = rx(
    r"^(please|pls|plz|it|this|that|one|the|a|booking|request|slot|now|ahead|for|me|i|you|we|us|to|want|wanna|lets|let|and|then|just|go|sounds|looks|good|great|perfect|thanks|thank|kar|karo|do|de|dena|kardo|bhai|sir|its|is|all|set|with|on|of|my)$",
    "",
)
# A pasted approval hash, and thumbs-up/down style marks: read as answer words.
_HASH = rx(r"\b[a-f0-9]{64}\b")
_YES_MARKS = rx("[👍✅✔]", "")
_NO_MARKS = rx("[👎❌✖]", "")
_APOSTROPHES = rx("['’]", "")
_NOT_LETTERS = rx(r"[^a-z]+", "")


def is_decision_reply(text: str) -> bool:
    """
    Whether the message is a typed answer to a booking request: "yes", "ok go ahead", "confirm", "no", "approve <hash>".
    Such text never approves, rejects or changes anything: the caller answers it with fixed wording pointing at the
    card's buttons. Deterministic and whole-message: every word must be an answer word or filler.
    """
    lowered = _HASH.sub(" paramshash ", text.lower())
    lowered = _APOSTROPHES.sub("", _NO_MARKS.sub(" no ", _YES_MARKS.sub(" yes ", lowered)))
    words = [w for w in _NOT_LETTERS.split(lowered) if w]
    if not words or len(words) > 10:
        return False
    return any(_REPLY_WORDS.search(w) for w in words) and all(_REPLY_WORDS.search(w) or _FILLER_WORDS.search(w) for w in words)


_BOOK = rx(r"\bbook\b")


def is_book_reply(text: str) -> bool:
    """ "book it": a typed answer that asks for a booking. With no request open there is nothing it answers."""
    return bool(_BOOK.search(text)) and is_decision_reply(text)


# The whole message must be that question: one that also asks for something else keeps its usual handling.
_WALK_IN_CANCEL_QUESTION = rx(
    r"^\s*(?:(?:can|could|may) (?:i|you)|how (?:do|can) i|is it possible to|am i able to)\s+(?:please\s+|still\s+)?cancel\s+(?:(?:my|the|an?|this|that)\s+)?(?:(?:existing|current|pending|active)\s+)?walk[- ]?in(?:\s+request)?\s*[?.!]*\s*$"
)


def is_walk_in_cancel_question(text: str) -> bool:
    return bool(_WALK_IN_CANCEL_QUESTION.search(text))


# ---------- requests to pay, refund, cancel, control charging or use the wallet ----------

# How such a message begins: the verb itself, or a polite or "how do I" form of it. Anchored.
_ASKING = r"^\s*(?:(?:hey|hi|ok|okay|so|now|and|also)[,!\s]+)*(?:(?:please|pls|plz|kindly|just)\s+)?(?:(?:(?:can|could|will|would|may|shall)\s+(?:you|u|i)|how\s+(?:do|can|should|would)\s+i|i\s+(?:want|need|wanna|would\s+like|'?d\s+like)(?:\s+(?:you\s+)?to)?|let\s+me|is\s+it\s+possible\s+to|help\s+me(?:\s+to)?)\s+)?(?:(?:please|pls|plz|kindly|just|still)\s+)?"
_CHARGE_OBJECT = r"(?:(?:my|the|this|a|an)\s+)?(?:(?:car|ev|vehicle)(?:'s)?\s+)?(?:charging|charge|charger|session)\b"

# Tried in order: the first that matches names the request.
_ACTION_REQUESTS = [
    ("cancel_walk_in", rx(_ASKING + r"cancel\b.*\bwalk[- ]?ins?\b")),
    ("cancel_booking", rx(_ASKING + r"cancel\b.*\b(?:booking|bookings|reservation|slot)\b")),
    ("stop_charging", rx(_ASKING + rf"(?:stop|end|finish|terminate|cancel|disconnect)\s+{_CHARGE_OBJECT}")),
    ("start_charging", rx(_ASKING + rf"(?:start|begin|initiate|resume|activate)\s+(?:(?:charging|to\s+charge)\b|{_CHARGE_OBJECT})")),
    ("refund", rx(_ASKING + r"(?:refund\b|(?:get|have|claim|request|give\s+me|send\s+me)\b.*\brefund\b|(?:a\s+)?refund\b)")),
    (
        "wallet",
        rx(_ASKING + r"(?:(?:add|load|put|deposit|withdraw|transfer)\b.*(?:\b(?:money|funds|wallet|balance|rupees?|rs)\b|₹)|(?:top[- ]?up|recharge)\b.*\b(?:wallet|balance)\b|(?:top[- ]?up)\b)"),
    ),
    (
        "wallet",
        rx(
            r"^\s*(?:(?:what(?:'s| is)|show(?: me)?|check|tell me|how much(?: (?:money|balance))?(?: is| do i have)?(?: in)?)\s+)(?:(?:is\s+)?(?:in\s+)?(?:my|the)\s+)?wallet(?:\s+balance)?\b|^\s*(?:my\s+)?wallet(?:\s+balance)?\s*\??\s*$"
        ),
    ),
    ("pay", rx(_ASKING + r"(?:pay|repay|make\s+(?:a|the|my)\s+payment|settle\s+(?:my|the|this)\s+(?:bill|dues?|payment|amount|balance))\b")),
]


def action_request(text: str) -> str | None:
    """
    Whether the driver asks for something only the app's own screens (or the station) can do. Deterministic, before any
    model call. Never a status question (read first), and not a message that also asks for a station search.
    """
    if SEARCH_INTENT.search(text):
        return None
    return next((name for name, pattern in _ACTION_REQUESTS if pattern.search(text)), None)


# ---------- a search distance ----------

# The farthest a driver may ask a station search to reach.
MAX_SEARCH_KM = 2000
# The whole message must be the distance, with at most the words that ask for stations: one that also asks for something
# else ("cheapest within 50 km") is left to the model.
_RADIUS_ONLY = rx(
    r"^\s*(?:(?:hey|hi|ok|okay|so|and|now|also)[,!\s]+)*(?:(?:please|pls|plz|kindly|can you|could you|will you)\s+)*(?:(?:check|find|search|show|list|see|get|look)(?:\s+for)?(?:\s+me)?\s+)?(?:(?:the|that|this|it|again|all|any|nearest|nearby|charging|stations?|chargers?)\s+)*(?:(?:with|within|in|for)\s+)?(?:(?:a|the)\s+)?(?:(?:radius|distance|range)\s+of\s+)?(\d{1,4}(?:\.\d+)?)\s*(?:kms?|kilomet(?:er|re)s?)(?:\s+(?:radius|distance|range))?(?:\s+please)?\s*[?.!]*\s*$"
)


def radius_request(text: str) -> float | None:
    """The distance of a message that only asks for stations within it, or None."""
    found = _RADIUS_ONLY.search(text)
    km = float(found[1]) if found else 0
    return km if 0 < km <= MAX_SEARCH_KM else None


# ---------- the driver's favorite stations ----------

# The word is often misspelt ("favoriate", "favrit"). "Favor" alone is not it.
_FAVORITES = rx(r"\b(?:fav(?:s|o?u?[a-z]{0,3}t[a-z]{0,2})?|saved\s+(?:charging\s+)?(?:stations?|chargers?))\b")
_CHANGES_FAVORITES = rx(r"\b(?:add|put|save|mark|set)\b.*\b(?:to|as|in|into)\s+(?:(?:my|the|a)\s+)?fav|\b(?:remove|delete|unmark)\b.*\bfav|\bunfavou?rite\b")


def asks_for_favorites(text: str) -> bool:
    """ "my favorite stations": only the driver's saved stations are meant."""
    return bool(_FAVORITES.search(text))


def changes_favorites(text: str) -> bool:
    """Asks to add or remove a favorite, which only the app's own button does."""
    return bool(_CHANGES_FAVORITES.search(text))


# ---------- references to the latest list ----------

_ORDINALS = {"first": 1, "1st": 1, "second": 2, "2nd": 2, "third": 3, "3rd": 3, "fourth": 4, "4th": 4, "fifth": 5, "5th": 5}
_COUNTS = {"two": 2, "three": 3, "four": 4, "five": 5, "2": 2, "3": 3, "4": 4, "5": 5}
# A message that asks for a new search: references in it may mean the new list, so they are left to the normal checks.
SEARCH_INTENT = rx(r"\b(find|search|look for|nearest|nearby|near me|closest|cheapest|fastest|around here|within \d)")

# For station references only: anything that looks like a charger's number is not a station's.
_CHARGER_MENTION = rx(r"\b(?:c\s?|(?:charger|plug)\s*(?:(?:number|no\.?)\s*|#\s*)?)(\d{1,2})\b(?!\s*(?:kw|km))")
_CHARGER_ORDINAL = rx(r"\b(first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th)\s+(?:charger|plug)\b")
# What names a charger to filter by. Several cars are called C3 or C5, so a bare "C3" is a charger only where the words
# around it say so: "on C2", "C2 only", "what about C2". "my Citroen C3" is the car. "C2" alone could be either.
_CHARGER_WORD = rx(r"\b(?:charger|plug)\s*(?:(?:number|no\.?)\s*|#\s*)?(\d{1,2})\b(?!\s*(?:kw|km))")
_C_AFTER = rx(r"\b(?:on|at|only|just|about|charger|plug|use)\s+c(\d{1,2})\b")
_C_BEFORE = rx(r"\bc(\d{1,2})\s+(?:only|slots?|charger|instead)\b")
_C_PAIR = rx(r"\bc(\d{1,2})\s*(?:,|\/|&|\bor\b|\band\b)\s*c(\d{1,2})\b")
_CAR_BEFORE = rx(r"(?:citro[eëË]n|\bcar\s+is|[eëË]-)\s*$")
_CAR_AFTER = rx(r"^\s*(?:aircross|picasso|hatchback|suv)\b")


def named_charger(text: str) -> int | None:
    """The one charger the message names, or None when it names none or several. C1 is 1."""
    named: set[int] = set()
    for m in _CHARGER_WORD.finditer(text):
        named.add(int(m[1]))
    for m in _CHARGER_ORDINAL.finditer(text):
        named.add(_ORDINALS[m[1].lower()])
    for pattern in (_C_AFTER, _C_BEFORE):
        for m in pattern.finditer(text):
            at = m.start() + m[0].lower().find(f"c{m[1]}")
            if _CAR_BEFORE.search(text[:at]) or _CAR_AFTER.search(text[at + len(m[1]) + 1 :]):
                continue
            named.add(int(m[1]))
    # "C1 or C2": two chargers, so neither is the filter.
    if named:
        for m in _C_PAIR.finditer(text):
            named.update((int(m[1]), int(m[2])))
    if len(named) != 1:
        return None
    only = next(iter(named))
    return only if 1 <= only <= 21 else None


_ABOUT_BEFORE_C = rx(r"\babout\s+(?=c\d)")


def named_only_by_about(text: str) -> bool:
    """Whether the only thing that makes a "C2" a charger is the word "about" before it ("what about C2?")."""
    return named_charger(text) is not None and named_charger(_ABOUT_BEFORE_C.sub("", text)) is None


# Words that make a following "C3" the driver's car.
_OWN_CAR = rx(r"(?:\b(?:my|a|an|drive|drives|driving|own|have|got)|citro[eëË]n|\bcar\s+is|[eëË]-)\s*$")
_CITROEN = rx(r"citro[eëË]n")
_BARE_C = rx(r"\bc(\d{1,2})\b")


def ambiguous_charger(text: str) -> int | None:
    """The number of a "C2" that could be a charger or a car, when nothing in the message says which."""
    if named_charger(text) is not None or _CITROEN.search(text) or _C_PAIR.search(text):
        return None
    unsure = {int(m[1]) for m in _BARE_C.finditer(text) if not _OWN_CAR.search(text[: m.start()]) and not _CAR_AFTER.search(text[m.end() :])}
    if len(unsure) != 1:
        return None
    only = next(iter(unsure))
    return only if 1 <= only <= 21 else None


# "all chargers", "any charger": the driver drops the charger chosen earlier.
ALL_CHARGERS = rx(r"\b(?:all|any|every)\s+(?:of\s+the\s+)?(?:chargers?|plugs?)\b")

# ---------- questions about how paying works ----------

_PAY_METHOD = rx(
    r"\b(?:upi|g[- ]?pay|google\s+pay|phone\s?pe|paytm|bhim|net[- ]?banking|(?:credit|debit)\s+cards?|(?:by|with|using|via)\s+(?:a\s+|my\s+)?(?:card|cash)|(?:accept|take|support)s?\s+(?:cards?|cash)|(?:cards?|cash)\s+(?:accepted|supported|allowed)|payment\s+(?:method|mode|option|type)s?|ways?\s+(?:to|of)\s+pay(?:ing)?)\b"
)
_METHOD_FOLLOW_UP = rx(
    r"^\s*(?:and|or|what\s+about|how\s+about)\s+(?:(?:by|with|using|via)\s+)?(?:a\s+|my\s+)?(?:upi|cards?|cash|credit\s+cards?|debit\s+cards?|net[- ]?banking|g[- ]?pay|google\s+pay|phone\s?pe|paytm)\s*[?.!]*\s*$"
)
# Asked as a question, about paying in general or by the driver themselves: not the assistant being told to pay.
_ASKS_HOW = rx(
    r"^\s*(?:(?:hey|hi|ok|okay|so|and|also)[,!\s]+)*(?:can\s+(?:i|we)|could\s+i|may\s+i|do(?:es)?\s+(?!(?:it|this|that)\s+now)|is\b|are\b|what\b|which\b|how\b|will\b|where\b|any\b)|\b(?:accepted|supported|allowed)\s*\?"
)
_OWN_PAYMENT_STATE = rx(r"\b(?:gone|went|through|status|failed|pending|owe|owed|due|did\s+i|have\s+i)\b")
_TELLS_TO_PAY = rx(r"^\s*(?:please\s+)?pay\b|\b(?:can|could|will|would)\s+(?:you|u)\s+(?:please\s+)?pay\b")


def is_payment_method_question(text: str) -> bool:
    """ "Can I pay with UPI?": asks how paying works. Answered with what the app accepts; nothing is paid."""
    if _METHOD_FOLLOW_UP.search(text):
        return True
    return bool(_PAY_METHOD.search(text) and _ASKS_HOW.search(text) and not _TELLS_TO_PAY.search(text) and not _OWN_PAYMENT_STATE.search(text) and not SEARCH_INTENT.search(text))


_RANGE = rx(r"\b(?:first|top) (two|three|four|five|[2-5])\b", "")
_ALL = rx(r"\ball (two|three|four|five|[2-5])\b|\ball (of )?(them|these|those)\b|\b(them|these|those) all\b", "")
_BOTH = rx(r"\bboth\b", "")
_OTHER = rx(r"\bthe other (one|station)\b", "")
_ORDINAL_WORD = rx(r"\b(first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th)\b(?! time)", "")
_NUMBERED = rx(r"(?:\b(?:number|no\.?|station|option|stn)\s*|#)(\d{1,2})\b", "")
_NTH_ONE = rx(r"\b(\d{1,2})(?:st|nd|rd|th)? one\b", "")
_SELECTED = rx(r"\bselected\b|\bthe one i (picked|chose|selected)\b", "")
_PRONOUN = rx(
    r"\b(that|this) (one|station|charger|place|hub)\b|\bis it (free|available|open|busy|cheap\w*|fast\w*)\b|\b(slots?|chargers?|price|availability) (at|for|of) (it|that|this)\b|\bcompare (it|them)\b",
    "",
)


def detect_list_references(text: str) -> dict[str, Any]:
    if SEARCH_INTENT.search(text):
        return {"kind": "none"}
    # A charger's number is not a station's.
    t = _CHARGER_MENTION.sub(" ", _CHARGER_ORDINAL.sub(" ", f" {text.lower()} "))
    positions: set[int] = set()

    found = _RANGE.search(t)
    if found:
        positions.update(range(1, _COUNTS[found[1]] + 1))
        t = t.replace(found[0], " ", 1)
    every = _ALL.search(t)
    if every:
        return {"kind": "all", "count": _COUNTS[every[1]]} if every[1] else {"kind": "all"}
    if _BOTH.search(t):
        return {"kind": "both"}
    if _OTHER.search(t):
        return {"kind": "other"}

    for m in _ORDINAL_WORD.finditer(t):
        positions.add(_ORDINALS[m[1]])
    for m in _NUMBERED.finditer(t):
        positions.add(int(m[1]))
    for m in _NTH_ONE.finditer(t):
        positions.add(int(m[1]))
    selected = bool(_SELECTED.search(t))
    if positions or selected:
        return {"kind": "refs", "positions": sorted(positions), "selected": selected}
    if _PRONOUN.search(t):
        return {"kind": "pronoun"}
    return {"kind": "none"}


def _problem(code: str, message: str, values: dict[str, int] | None = None) -> dict[str, Any]:
    problem: dict[str, Any] = {"code": code, "message": message}
    if values is not None:
        problem["values"] = values
    return {"positions": [], "selected": False, "problem": problem}


def plan_references(detected: dict[str, Any], state: dict[str, Any], now: datetime, max_age_ms: int) -> dict[str, Any] | None:
    """
    Turns what the message refers to into stations of this conversation's state, or a question for the driver.
    A plan is {"positions": [...], "selected": bool, "problem"?: {code, message, values?}}.
    """
    kind = detected["kind"]
    if kind == "none":
        return None
    results = state["lastResults"]
    n = len(results)
    listed_at = state.get("lastResultsAt")
    fresh = n > 0 and listed_at is not None and to_ms(now) - to_ms(listed_at) <= max_age_ms
    need_list = kind != "refs" or len(detected["positions"]) > 0
    stale = n > 0 and not fresh
    selected_station = state.get("selectedStation")
    which = f"Which station do you mean? Tell me its number from the list (1–{n}), or select one on the map."

    if kind == "refs" and detected["selected"] and not selected_station:
        return _problem("NO_SELECTION", "No station is selected on the map. Select one on the map, or tell me its number from the list.")
    if kind == "pronoun":
        if selected_station:
            return {"positions": [], "selected": True}
        if fresh and n == 1:
            return {"positions": [1], "selected": False}
        if not fresh:
            return None  # nothing it could refer to: leave it to the normal flow
        return _problem("AMBIGUOUS", which, {"shown": n})
    if need_list and n == 0:
        return _problem("NO_RESULTS", "I haven't shown you any stations in this conversation yet. Ask me to find stations first, or select one on the map.")
    if need_list and stale:
        return _problem("STALE_RESULTS", "The station list I showed earlier is out of date and may have changed. Ask me to search again, and then tell me which one you mean.")

    def out_of_range() -> dict[str, Any]:
        more = f"–{n}" if n > 1 else ""
        return _problem("OUT_OF_RANGE", f"I only showed {n} station{'' if n == 1 else 's'}. Which one do you mean (1{more})?", {"shown": n})

    if kind == "other":
        last = state.get("lastSlots")
        others = [r for r in results if r["stationId"] != (last or {}).get("stationId")]
        if n == 2 and last and len(others) == 1:
            return {"positions": [others[0]["position"]], "selected": False}
        return _problem("AMBIGUOUS", which, {"shown": n})
    if kind == "all":
        count = detected.get("count")
        if count is not None and count > n:
            return out_of_range()
        return {"positions": list(range(1, min(count if count is not None else n, 5) + 1)), "selected": False}
    if kind == "both":
        if n == 2:
            return {"positions": [1, 2], "selected": False}
        return _problem("AMBIGUOUS", f"I showed {n} stations. Which two do you mean? Tell me their numbers.", {"shown": n})
    if any(p < 1 or p > n for p in detected["positions"]):
        return out_of_range()
    return {"positions": detected["positions"], "selected": detected["selected"]}
