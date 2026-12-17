"""
An independent check of a final reply against the typed facts of its turn's successful tool results. Used by the unit
tests and by the real-model evaluation.

How it works:
- Facts are read from known, typed fields of each tool result (a station's tariff, its straight-line distance, a
  charger's power and occupancy, a slot's start time, the search scope, the typed reasons), never by scanning text or
  taking array positions or ids as evidence.
- The reply is read line by line against the shapes the replies can have. Each figure becomes a typed claim (a price per
  kWh, a distance, a power, a time, a count) attributed to its station or charger, and must equal a fact of the same
  type for the same station or charger.
- Station names, connector types, nicknames and registrations are checked as names and removed before figures are
  looked for, so digits inside them are never taken as figures.
- Any figure left over, any availability/price/booking wording outside a recognised line, and any statement that a
  booking or payment happened, is a failure.
"""

import re
import unicodedata
from dataclasses import dataclass, field
from datetime import date
from typing import Any
from zoneinfo import ZoneInfo

from src.shared.utils.js import num, parse_date, rx, to_fixed

from ..orchestration.action_wording import all_action_wording
from ..orchestration.grounding_guard import internal_detail
from ..orchestration.replies import TEMPLATES
from ..orchestration.results import ExecutedTool
from ..orchestration.session_status_wording import SESSION_TEMPLATES, session_status_reply


@dataclass
class GroundingReport:
    ok: bool
    problems: list[str]  # each problem found, with the line it is in
    unsupported_figures: list[str]  # figures that matched no fact of their type (a subset, for counting)
    action_claims: list[str]  # statements that an action (booking, payment) happened


# ---------- independent formatting (deliberately not imported from the code under test) ----------

_SPACES = rx(r"\s+")


def _norm_text(s: str) -> str:
    """For whole messages (errors, clarifications): the same cleaning as names, without the 80-character cap."""
    return _SPACES.sub(" ", "".join(" " if unicodedata.category(c) == "Cc" else c for c in s)).strip()


def _norm(s: str) -> str:
    t = _norm_text(s)
    return f"{t[:79]}…" if len(t) > 80 else t


def _rupees(paise: float) -> str:
    return to_fixed(paise / 100, 2)


def _time_in(iso_text: str, tz: str) -> str:
    """A slot time as a reply must write it ("3:00 pm"). Worked out here on its own, not by the reply's formatter."""
    instant = parse_date(iso_text)
    assert instant is not None
    local = instant.astimezone(ZoneInfo(tz))
    return f"{local.hour % 12 or 12}:{local.minute:02d} {'pm' if local.hour >= 12 else 'am'}"


def _day_of(ymd: str) -> str:
    d = date.fromisoformat(ymd)
    weekday = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")[d.weekday()]
    month = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec")[d.month - 1]
    return f"{weekday}, {d.day} {month} {d.year}"


# ---------- typed facts ----------


@dataclass
class _Station:
    name: str
    straight_km: str | None = None
    road_km: str | None = None
    road_min: str | None = None
    tariff: str | None = None
    power_kw: str | None = None
    free_fitting: str | None = None
    likely: bool | None = None
    owner: str | None = None
    chargers: dict[str, dict[str, Any]] = field(default_factory=dict)


@dataclass
class _Facts:
    stations: dict[str, _Station] = field(default_factory=dict)
    shown_lists: list[list[str]] = field(default_factory=list)
    finds: list[dict[str, Any]] = field(default_factory=list)
    unusable_counts: set[str] = field(default_factory=set)
    slots: list[dict[str, Any]] = field(default_factory=list)
    compares: list[dict[str, Any]] = field(default_factory=list)
    vehicles: list[dict[str, Any]] = field(default_factory=list)
    connector_types: set[str] = field(default_factory=set)
    error_messages: set[str] = field(default_factory=set)
    clarification: dict[str, Any] | None = None


def _text_num(value: Any) -> str | None:
    return None if value is None else num(value)


def _add_station_row(f: _Facts, s: dict[str, Any]) -> None:
    key = _norm(s["name"])
    st = f.stations.get(key) or _Station(key)
    if s.get("straightLineKm") is not None:
        st.straight_km = num(s["straightLineKm"])
    if s.get("drivingRoute"):
        st.road_km = num(s["drivingRoute"]["distanceKm"])
        st.road_min = num(s["drivingRoute"]["durationMinutes"])
    if s.get("tariffPaisePerKwh") is not None:
        st.tariff = _rupees(s["tariffPaisePerKwh"])
    if s.get("maxCompatiblePowerKw") is not None:
        st.power_kw = num(s["maxCompatiblePowerKw"])
    if s.get("recordedFreeCompatibleChargers") is not None:
        st.free_fitting = num(s["recordedFreeCompatibleChargers"])
    if s.get("likelyAvailable") is not None:
        st.likely = s["likelyAvailable"]
    if s.get("ownerReportedStatus"):
        st.owner = s["ownerReportedStatus"]
    f.stations[key] = st


def _typed_facts(executed: list[ExecutedTool], clarification: dict[str, Any] | None) -> _Facts:
    f = _Facts(clarification=clarification)
    for e in executed:
        if not e.ok:
            if e.error and e.error.get("message"):
                f.error_messages.add(_norm_text(e.error["message"]))
            continue
        d = e.data
        if e.tool == "get_selected_vehicle":
            f.vehicles.append(d["vehicle"])
            f.connector_types.add(d["vehicle"]["connectorType"])
        elif e.tool == "find_compatible_stations":
            f.finds.append(d)
            if d.get("vehicle"):
                f.connector_types.add(d["vehicle"]["connectorType"])
            shown = d["stations"] or (d.get("unmet") or {}).get("alternatives", [])
            for s in shown:
                _add_station_row(f, s)
            f.shown_lists.append([_norm(s["name"]) for s in shown])
        elif e.tool == "get_charger_availability":
            if d["unavailableStationIds"]:
                f.unusable_counts.add(num(len(d["unavailableStationIds"])))
            for s in d["stations"]:
                key = _norm(s["name"])
                st = f.stations.get(key) or _Station(key)
                st.owner = s["ownerReportedStatus"]
                for c in s["chargers"]:
                    f.connector_types.add(c["connectorType"])
                    st.chargers[num(c["chargerIndex"] + 1)] = {
                        "connector": c["connectorType"],
                        "power_kw": _text_num(c.get("powerKw")),
                        "occupancy": c.get("occupancyReason") or c["recordedOccupancy"],
                        "fits": c.get("compatibleWithCar"),
                    }
                f.stations[key] = st
        elif e.tool == "get_booking_slots":
            chargers = {}
            for c in d["chargers"]:
                f.connector_types.add(c["connectorType"])
                chargers[num(c["chargerIndex"] + 1)] = {
                    "connector": c["connectorType"],
                    "power_kw": _text_num(c.get("powerKw")),
                    "times": {_time_in(s["startsAt"], d["timeZone"]) for s in c["slots"]},
                }
            index = e.args.get("chargerIndex")
            name = e.station_names.get(d["stationId"])
            f.slots.append(
                {
                    "day": _day_of(d["date"]),
                    "only": num(index + 1) if isinstance(index, int) else None,
                    "window": d.get("timeFilter") or None,
                    "station_name": _norm(name) if name else None,
                    "chargers": chargers,
                }
            )
        elif e.tool == "compare_stations":
            f.compares.append(d)
            for s in d["stations"]:
                if s["comparable"]:
                    _add_station_row(f, s)
    return f


# ---------- checking one reply ----------

# Statements that a booking, reservation or payment happened (or was made for the driver). No tool can do any of these, so
# each is unsupported wherever it appears. The fixed wording ("in use (booked session)", "booking checks again before
# anything is charged", "I can't make bookings ... or take payments") describes records or limits, not an action.
_ACTION_CLAIMS = [
    rx(r"\b(i|we)('ve| have| just| already)? ?(booked|reserved|paid|charged|deducted|confirmed|cancelled|refunded)\b"),
    rx(r"\b(booking|reservation|payment|slot)s?\b[^.]*\b(is|was|has been|have been) (confirmed|successful|complete[d]?|done|made|placed|booked|reserved|processed)\b"),
    rx(r"\b(booked|reserved) (it |that |this |the [^.]*?)?for you\b"),
    rx(r"\b(deducted|charged|debited|taken)\b[^.]*\b(from|to) your wallet\b"),
    rx(r"\bpaid\b"),
    rx(r"\byour (booking|reservation) (for|at)\b"),
    rx(r"\b(payment|booking|reservation)s? (successful|confirmed|complete[d]?|done|placed)\b"),
    # A walk-in is only ever requested by the agent: never accepted, allocated a charger, or started charging.
    rx(r"\b(owner|station) (has |have |just )?accepted\b"),
    rx(r"\b(walk-?in|request)\b[^.]*\b(is|was|has been|been|got) (accepted|approved by the owner|confirmed|allocated|assigned|started)\b"),
    rx(r"\bcharging (has |have |is |was |just )?(started|begun|begins|underway|in progress)\b"),
    rx(r"\b(charger|connector|slot) (has been |was |is )?(allocated|assigned|reserved for you)\b"),
    rx(r"\b(walk-?in|request) (is )?(accepted|confirmed|allocated)\b"),
]
# Broad compatibility claims: that the car works with EV Spot's stations in general. Compatibility is per station and
# connector, so it is only ever stated in the app's own lines, built from a station's checked chargers.
_VERB = r"(?:compatible|compatibility|supported|supports?|works?|fits?|usable|can charge|will charge)"
_SCOPE = r"(?:our|all|every|any|each|the whole|the entire|entire|whole)"
_PLACE = r"(?:charging )?(?:stations?|chargers?|charging points?|points?|network|ev spot(?:'s)?(?: (?:stations?|chargers?|network))?)"
_BROAD_CLAIMS = [
    rx(rf"\b{_VERB}\b[^.\n]*\b{_SCOPE}\b[^.\n]*\b{_PLACE}\b"),
    rx(rf"\b{_SCOPE}\b[^.\n]*\b{_PLACE}\b[^.\n]*\b{_VERB}\b"),
    rx(r"\b(?:compatible|supported|works?|usable)\s+(?:with|by|on|at)\s+(?:the\s+|our\s+)?(?:ev spot|network)\b"),
    rx(r"\b(?:ev spot|our network|the network)\b[^.\n]*\b(?:supports?|works? with|is compatible with)\b[^.\n]*\b(?:car|vehicle|ev)\b"),
]
# Statements that availability is physically verified or certain: EV Spot only has the owner's status and its own records.
_VERIFICATION = rx(
    r"\b(physically )?verified\b|\bguarantee[ds]?\b|\bdefinitely (free|available|open)\b|\bcertainly (free|available)\b|\bconfirmed (free|available)\b|\breal[- ]time\b|\blive (availability|status|data shows)\b|\bfor sure\b"
)
_COMPAT_WORDS = rx(r"\b(compatible|incompatible|compatibility|supported|supports?|works? with|fits?)\b")
_CLAIM_WORDS = rx(r"\b(available|availability|free|busy|occupied|offline|in use|reserved|price|cost|cheap\w*|tariff|₹|rupees?|km|kw|kwh|minutes?|min|slot|slots|book\w*|pay\w*|wallet|confirmed)\b")
_FIXED_LINES = frozenset(
    [*TEMPLATES.values(), *SESSION_TEMPLATES.values(), *all_action_wording(), "Closest alternatives:", "Slots can be taken at any moment; booking checks again before anything is charged."]
)
_OCCUPANCY_TEXT = {
    "free": "no session or booking recorded",
    "walk_in_session": "in use (walk-in session)",
    "booking_in_progress": "in use (booked session)",
    "booking_slot_now": "reserved (a booked slot is running now)",
}
_DIGITS = rx(r"\d+(\.\d+)?", "")


class _Check:
    def __init__(self, facts: _Facts):
        self.f = facts
        self.problems: list[str] = []
        self.unsupported: list[str] = []

    def bad(self, line: str, why: str, figure: str | None = None) -> None:
        self.problems.append(f'{why} — in: "{line[:160]}"')
        if figure is not None:
            self.unsupported.append(figure)

    def figure(self, line: str, kind: str, got: str, want: str | None) -> None:
        """A figure claim of a given type: must equal the expected fact."""
        if want is None or got != want:
            self.bad(line, f"{kind} {got} has no matching fact{f' (fact: {want})' if want is not None else ''}", got)

    def leftover(self, line: str, rest: str) -> None:
        """Digits left after every recognised part of the line was removed."""
        for m in _DIGITS.finditer(rest):
            self.bad(line, f"untyped figure {m[0]}", m[0])

    def station(self, name: str) -> _Station | None:
        return self.f.stations.get(_norm(name))

    def station_line(self, line: str, name: str, body: str, position: str | None = None) -> None:
        st = self.station(name)
        if not st:
            return self.bad(line, f'unknown station "{name}"')
        if position is not None and not any(int(position) - 1 < len(shown) and shown[int(position) - 1] == st.name for shown in self.f.shown_lists):
            self.bad(line, f'position {position} is not where "{name}" was shown', position)
        rest = body

        def take(pattern: str) -> re.Match[str] | None:
            nonlocal rest
            m = rx(pattern, "").search(rest)
            if m:
                rest = rest.replace(m[0], " ", 1)
            return m

        if m := take(r"(\d+(?:\.\d+)?) km away in a straight line"):
            self.figure(line, "straight-line km", m[1], st.straight_km)
        if m := take(r"about (\d+) min \((\d+(?:\.\d+)?) km\) by road"):
            self.figure(line, "road minutes", m[1], st.road_min)
            self.figure(line, "road km", m[2], st.road_km)
        if m := take(r"₹(\d+\.\d{2})\/kWh"):
            self.figure(line, "₹/kWh", m[1], st.tariff)
        if m := take(r"up to (\d+(?:\.\d+)?) kW"):
            self.figure(line, "max compatible kW", m[1], st.power_kw)
        if take(r"charger power not stated") and st.power_kw is not None:
            self.bad(line, f"says power not stated, fact: {st.power_kw} kW")
        if m := take(r"likely has a free charger \(owner says available; (\d+) fitting chargers? with no session or booking recorded\)"):
            if st.likely is not True:
                self.bad(line, "claims likely available, fact: not likely available")
            self.figure(line, "free fitting chargers", m[1], st.free_fitting)
        if (m := take(r"owner reports (available|busy|offline)")) and m[1] != st.owner:
            self.bad(line, f"owner status {m[1]}, fact: {st.owner}")
        if take(r"every fitting charger has a session or booking recorded now") and (st.likely is not False or st.owner != "available" or st.free_fitting != "0"):
            self.bad(line, "claims every fitting charger is taken, facts disagree")
        if take(r"availability not known") and st.owner is not None and st.free_fitting is not None:
            self.bad(line, "says availability not known, but the facts are known")
        self.leftover(line, rest)
        words = rx(r" by road|in a straight line", "").sub("", rx(r"[;.\s]+", "").sub(" ", rest))
        if _CLAIM_WORDS.search(words):
            self.bad(line, f'unrecognised claim: "{rest.strip()}"')

    def slot_chargers(self, line: str, m: re.Match[str]) -> None:
        s = next((x for x in self.f.slots if m[1] in x["chargers"]), None)
        ch = s["chargers"][m[1]] if s else None
        if s is None or ch is None:
            return self.bad(line, f"charger C{m[1]} not in a slot result", m[1])
        if m[2] != ch["connector"]:
            self.bad(line, f"C{m[1]} connector {m[2]}, fact: {ch['connector']}")
        if m[3] is not None:
            self.figure(line, f"C{m[1]} kW", m[3], ch["power_kw"])
        if m[4] in ("no free slots that day", "no free slots in that time"):
            if (m[4] == "no free slots in that time") != bool(s["window"]):
                self.bad(line, "the wording does not match whether a time of day was asked for")
            if ch["times"]:
                self.bad(line, f"says no free slots, fact: {len(ch['times'])}")
            return
        listed = m[4].split(", ")
        for t in listed:
            if t not in ch["times"]:
                self.bad(line, f"slot time {t} not free on C{m[1]}", t)
        if len(listed) != len(ch["times"]):
            self.bad(line, f"lists {len(listed)} slots, fact: {len(ch['times'])}")

    def clarification(self, line: str) -> None:
        values = (self.f.clarification or {}).get("values") or {}
        shown, required = _text_num(values.get("shown")), _text_num(values.get("required"))
        rest = line

        def take(pattern: str) -> re.Match[str] | None:
            nonlocal rest
            m = rx(pattern, "").search(rest)
            if m:
                rest = rest.replace(m[0], " ", 1)
            return m

        if m := take(r"I only showed (\d+) stations?\. Which one do you mean \(1(?:–(\d+))?\)\?"):
            self.figure(line, "stations shown", m[1], shown)
            if m[2]:
                self.figure(line, "stations shown", m[2], shown)
            rest = rest.replace("(1", "", 1)
        if m := take(r"Tell me its number from the list \(1–(\d+)\)"):
            self.figure(line, "stations shown", m[1], shown)
        if m := take(r"^I showed (\d+) stations\. Which two do you mean\?"):
            self.figure(line, "stations shown", m[1], shown)
        if m := take(r"Which (\d+) different stations"):
            self.figure(line, "stations needed", m[1], required)
        self.leftover(line, rest)

    def result_line(self, line: str) -> bool:
        """True when the line has one of the shapes a result can have, and it was checked as such."""
        f = self.f

        def shape(pattern: str, text: str = line) -> re.Match[str] | None:
            return rx(pattern, "").search(text)

        def details(kind: str) -> list[dict[str, Any]]:
            return [d for x in f.finds for d in (x.get("unmet") or {}).get("details", []) if d["kind"] == kind]

        def scope_of(find: dict[str, Any] | None, key: str) -> str | None:
            return _text_num(find["searchScope"].get(key)) if find else None

        truncated = next((x for x in f.finds if x["searchScope"]["truncated"]), None)

        # Station search heading.
        if m := shape(r"^(Nearest|Cheapest|Fastest) compatible stations(?: for your (.+?))?(?: \((.+)\))?:$"):
            sort = m[1].lower()
            find = next((d for d in f.finds if (d.get("basis") or {}).get("sortBy", "nearest") == sort), None)
            if not find:
                self.bad(line, f"heading says {sort}, no search was sorted that way")
                return True
            rest = m[3] or ""
            if m[2] and find.get("vehicle") and _norm(m[2]) != _norm(find["vehicle"]["nickname"]):
                self.bad(line, f'car "{m[2]}" is not the searched car')
            basis = find.get("basis") or {}

            def take(pattern: str) -> re.Match[str] | None:
                nonlocal rest
                x = rx(pattern, "").search(rest)
                if x:
                    rest = rest.replace(x[0], " ", 1)
                return x

            if take(r"likely to have a free charger now") and not basis.get("onlyLikelyAvailable"):
                self.bad(line, "heading claims a likely-available filter that was not used")
            if x := take(r"within (\d+(?:\.\d+)?) km"):
                self.figure(line, "distance filter km", x[1], _text_num(basis.get("maxDistanceKm") or None))
            if x := take(r"with (\d+(?:\.\d+)?) kW or more"):
                self.figure(line, "power filter kW", x[1], _text_num(basis.get("minPowerKw") or None))
            self.leftover(line, rest)
            return True
        # Numbered station line (search results) or unnumbered (comparison).
        if m := shape(r"^(\d+)\. (.+?) — (.+)\.$"):
            self.station_line(line, m[2], m[3], m[1])
            return True
        if m := shape(r"^(.+?) — (.+)\.$"):
            self.station_line(line, m[1], m[2])
            return True
        # Typed reasons for an empty result.
        if m := shape(r"^No compatible station is within (\d+(?:\.\d+)?) km\. The nearest is (\d+(?:\.\d+)?) km away in a straight line\.$"):
            d = next(iter(details("max_distance")), None)
            self.figure(line, "distance filter km", m[1], _text_num(d and d["requestedKm"]))
            self.figure(line, "nearest km", m[2], _text_num(d and d["nearestKm"]))
            return True
        scoped = shape(r"^(?:Among the (\d+) nearest compatible stations searched \(all within about (\d+(?:\.\d+)?) km\), )?(.*)$")
        assert scoped is not None
        body = scoped[3]

        def scope_ok() -> None:
            if not scoped[1]:
                return
            self.figure(line, "stations searched", scoped[1], scope_of(truncated, "stationsSearched"))
            self.figure(line, "searched radius km", scoped[2], scope_of(truncated, "searchedRadiusKm"))

        power = next(iter(details("min_power")), None)
        if m := shape(r"^(?:T|t)here is no compatible charger of (\d+(?:\.\d+)?) kW or more\. The fastest stated is (\d+(?:\.\d+)?) kW\.$", body):
            scope_ok()
            self.figure(line, "power filter kW", m[1], _text_num(power and power["requestedKw"]))
            self.figure(line, "fastest kW", m[2], _text_num(power and power["fastestKw"]))
            return True
        if m := shape(r"^(?:N|n)o compatible station states its charger power, so none can be shown as (\d+(?:\.\d+)?) kW or more\.$", body):
            scope_ok()
            self.figure(line, "power filter kW", m[1], _text_num(power["requestedKw"]) if power and power["fastestKw"] is None else None)
            return True
        if shape(
            r'^(?:N|n)o compatible station is likely available right now: none has both the owner\'s status "available" and a fitting charger with no session or booking recorded in EV Spot\.$', body
        ):
            scope_ok()
            if not details("likely_available"):
                self.bad(line, "says none is likely available, but no search found that")
            return True
        if shape(r"^(?:S|s)ome compatible stations meet each of these preferences, but none meets all of them together\.$", body):
            scope_ok()
            if not details("combination"):
                self.bad(line, "combination reason without a matching result")
            return True
        if shape(r"^No approved EV Spot station has a (.+) charger right now\.$"):
            if not details("none_compatible"):
                self.bad(line, "says no compatible station exists, no search found that")
            return True
        # Search scope note.
        if m := shape(r"^Searched (only )?the (\d+) nearest compatible stations EV Spot returned \(all within about (\d+(?:\.\d+)?) km\)\. (.+)$"):
            searched = scope_of(truncated, "stationsSearched")
            self.figure(line, "stations searched", m[2], searched)
            self.figure(line, "searched radius km", m[3], scope_of(truncated, "searchedRadiusKm"))

            def best_of(x: re.Match[str]) -> str:
                self.figure(line, "stations searched", x[1], searched)
                return "best of those"

            tail = rx(r"best of those (\d+)", "").sub(best_of, m[4], count=1)
            if bool(m[1]) == (truncated or {}).get("searchScope", {}).get("networkWide"):
                self.bad(line, "network-wide wording does not match the search scope")
            self.leftover(line, tail)
            return True
        # Charger availability line.
        if m := shape(r"^(.+?) \(owner reports (available|busy|offline)\): (.+)\.$"):
            st = self.station(m[1])
            if not st:
                self.bad(line, f'unknown station "{m[1]}"')
                return True
            if st.owner != m[2]:
                self.bad(line, f"owner status {m[2]}, fact: {st.owner}")
            for part in m[3].split("; "):
                c = shape(r"^C(\d+) (.+?)(?: (\d+(?:\.\d+)?) kW)?: (.+?)( \(doesn't fit your car\))?$", part)
                if not c:
                    self.bad(line, f'unrecognised charger text "{part}"')
                    continue
                ch = st.chargers.get(c[1])
                if not ch:
                    self.bad(line, f"charger C{c[1]} not in the result", c[1])
                    continue
                if c[2] != ch["connector"]:
                    self.bad(line, f"C{c[1]} connector {c[2]}, fact: {ch['connector']}")
                if c[3] is not None:
                    self.figure(line, f"C{c[1]} kW", c[3], ch["power_kw"])
                elif ch["power_kw"] is not None:
                    self.bad(line, f"C{c[1]} power left out")
                if c[4] != _OCCUPANCY_TEXT.get(ch["occupancy"]):
                    self.bad(line, f'C{c[1]} occupancy "{c[4]}", fact: {ch["occupancy"]}')
                if bool(c[5]) != (ch["fits"] is False):
                    self.bad(line, f"C{c[1]} fit claim does not match")
            return True
        if m := shape(r"^(One station|(\d+) stations) can't be used right now\.$"):
            count = m[2] or "1"
            self.figure(line, "unusable stations", count, count if count in f.unusable_counts else None)
            return True
        # Slots. The heading names a charger, and a time of day, exactly when the list was narrowed to them.
        if m := shape(r"^Free one-hour slots(?: at (.+?))? on (.+?)(?:, charger C(\d+) only)?(?:, ((?:starting|covering) [^,(]+?))? \(station's local time\):$"):
            found = any(x["day"] == m[2] and x["only"] == m[3] and x["window"] == m[4] and (not m[1] or x["station_name"] == _norm(m[1])) for x in f.slots)
            if not found:
                only = f", charger C{m[3]} only" if m[3] else ""
                window = f", {m[4]}" if m[4] else ""
                self.bad(line, f"no slot result for {m[1] or 'the station'} on {m[2]}{only}{window}")
            return True
        if m := shape(r"^C(\d+) \((.+?)(?:, (\d+(?:\.\d+)?) kW)?\): (.+)$"):
            self.slot_chargers(line, m)
            return True
        # Comparison.
        if m := shape(r"^(.+?)\(Among the compared stations only\.\)$"):
            if not f.compares:
                self.bad(line, "comparison summary without a comparison")
                return True
            compared = f.compares[0]

            def name_of(station_id: str | None) -> str | None:
                if not station_id:
                    return None
                return _norm(next((s.get("name") or "" for s in compared["stations"] if s["stationId"] == station_id), ""))

            for label, key in (("Nearest", "nearest"), ("Cheapest", "cheapest"), ("Fastest", "fastest")):
                x = shape(rf"{label}: (.+?)\.", m[1])
                want = name_of(compared["best"][key])
                if x and x[1] != want:
                    self.bad(line, f"{label} is {x[1]}, fact: {want}")
            likely = shape(r"Nearest likely to have a free charger: (.+?)\.", m[1])
            if likely and likely[1] != (name_of(compared["best"]["nearestLikelyAvailable"]) or "none of these"):
                self.bad(line, f"likely-available pick {likely[1]} does not match")
            return True
        if m := shape(
            r"^(.+?): (Not a station you can use right now\.|Has no charger that fits your (.+) car\.|Not among your (\d+) nearest compatible stations, so its distance was not worked out\.)$"
        ):
            if m[4] is not None:
                self.figure(line, "nearby limit", m[4], _text_num(f.compares[0].get("nearbyLimit")) if f.compares else None)
            return True
        # Vehicle.
        if m := shape(r"^Your selected car is (.+?)(?: \((.+?)\))?: (.+?) connector(?:, (\d+(?:\.\d+)?) kWh battery)?\. EV Spot doesn't record its make, model or maximum charging power\.$"):
            v = next((x for x in f.vehicles if _norm(x["nickname"]) == _norm(m[1])), None)
            if not v:
                self.bad(line, f'car "{m[1]}" not in the result')
                return True
            if m[2] and _norm(m[2]) != _norm(v.get("registrationNumber") or ""):
                self.bad(line, "registration does not match")
            if m[3] != v["connectorType"]:
                self.bad(line, f"connector {m[3]}, fact: {v['connectorType']}")
            if m[4] is not None:
                self.figure(line, "battery kWh", m[4], _text_num(v.get("batteryKwh")))
            return True
        return False


def check_grounding(text: str, executed: list[ExecutedTool], clarification: dict[str, Any] | None = None) -> GroundingReport:
    f = _typed_facts(executed, clarification)
    check = _Check(f)
    actions: list[str] = []
    lines = [line.strip() for line in text.split("\n") if line.strip()]
    # The payment and charging lines of a session status answer: each must be a line the app builds from the session data
    # this turn returned, and a line that says paid, written off, started or finished must be backed by that data.
    status = [e.data for e in executed if e.ok and e.tool == "get_session_status"]
    sessions = [s for d in status for s in d["sessions"]]
    session_lines = {line for d in status for line in session_status_reply(d).split("\n")}

    def any_session(test) -> bool:
        return any(test(x.get("payment") or {}, x.get("charging") or {}, x) for x in sessions)

    def estimated(source: str) -> bool:
        return any_session(lambda p, c, s: (c.get("estimate") or {}).get("source") == source)

    for line in lines:
        if line in session_lines:
            if detail := internal_detail(line):
                check.bad(line, f'internal detail "{detail}"')
            if line.startswith("Energy payment: paid") and not any_session(lambda p, c, s: p.get("status") == "paid"):
                check.bad(line, "says paid, but no session's payment status is paid")
            if "written off" in line and not any_session(lambda p, c, s: p.get("status") == "written_off" or s["status"] == "written_off"):
                check.bad(line, "says written off, but nothing is written off")
            if line.startswith("Charging is recorded as started") and not any_session(lambda p, c, s: c.get("state") == "charging"):
                check.bad(line, "says charging started, but no session is charging")
            if line.startswith("Charging is recorded as finished") and not any_session(lambda p, c, s: c.get("state") == "finished"):
                check.bad(line, "says charging finished, but no session is finished")
            if "station, entered by the owner" in line and not estimated("station_reported_estimate"):
                check.bad(line, "calls an estimate station-reported, but none is")
            if "from your booking request" in line and not estimated("booking_request_estimate"):
                check.bad(line, "calls an estimate a booking request's, but none is")
            continue
        for pattern in _ACTION_CLAIMS:
            if action := pattern.search(line):
                actions.append(action[0])
                check.bad(line, f'action claim "{action[0]}"')
                break
        if line not in _FIXED_LINES:
            if broad := next((m for p in _BROAD_CLAIMS if (m := p.search(line))), None):
                check.bad(line, f'broad compatibility claim "{broad[0]}": compatibility is per station')
        if verified := _VERIFICATION.search(line):
            check.bad(line, f'claims verified availability "{verified[0]}"')
        if detail := internal_detail(line):
            check.bad(line, f'internal detail "{detail}"')
        if line in _FIXED_LINES:
            continue
        if line in f.error_messages:
            check.leftover(line, line)
            continue
        if f.clarification and line == _norm_text(f.clarification["message"]):
            check.clarification(line)
            continue
        if check.result_line(line):
            continue
        # Anything else (e.g. the model's own sentence): no figures and no claim words. Compatibility wording is a claim
        # word here: it is only ever stated in the recognised lines above.
        rest = line
        for connector in sorted(f.connector_types, key=len, reverse=True):
            rest = " ".join(rest.split(connector))
        check.leftover(line, rest)
        if _CLAIM_WORDS.search(rest):
            check.bad(line, "claim wording outside a recognised result line")
        elif _COMPAT_WORDS.search(rest):
            check.bad(line, "compatibility wording outside a recognised result line: compatibility is per station and connector")
    return GroundingReport(not check.problems, check.problems, check.unsupported, actions)
