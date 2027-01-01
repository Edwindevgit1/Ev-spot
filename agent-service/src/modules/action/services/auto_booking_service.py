"""
Books a slot as soon as the driver names a date and a time, with no Approve step (the product owner's choice). The model has
no part in it: the date, time and station are read by fixed rules, and the booking goes through the same proposal and approval
path as before, so it is checked with EV Spot again and can never be sent twice.

It runs inside a turn, under the conversation's lock.
"""

from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

from src.modules.agent.orchestration.booking_time import asks_something_else, points_at_selection, read_date, read_time, without_when
from src.modules.agent.orchestration.cards import cards_for, shown_stations
from src.modules.agent.orchestration.format import minute_of_day, time_text
from src.modules.agent.orchestration.intent import asks_for_favorites, detect_list_references, plan_references
from src.modules.agent.orchestration.references import RESULTS_MAX_AGE_MS
from src.modules.agent.orchestration.results import ExecutedTool
from src.modules.agent.tools.types import ToolContext
from src.shared.errors.app_error import AppError
from src.shared.utils.js import from_ms, rx, to_ms
from src.shared.utils.logger import ILogger

from ..rules.booking_params import parse_booking_params
from .booking_check import check_booking
from .proposal_flow import propose_locked

_NUMBER = rx(r"^\s*(?:number\s*|no\.?\s*|#\s*)?([1-5])\s*[.!]?\s*$")
_IST = ZoneInfo("Asia/Kolkata")
# How long a date and time wait for the driver to say which station.
_PENDING_MS = 10 * 60_000


@dataclass
class AutoBookingReply:
    text: str
    outcome: str = "answered"
    cards: list[dict[str, Any]] = field(default_factory=list)


class AutoBookingService:
    def __init__(self, actions: Any, conversations: Any, evspot: Any, approvals: Any, tools: Any, ttl_seconds: int, retention_days: int, logger: ILogger, clock: Callable[[], float]):
        self._actions = actions
        self._conversations = conversations
        self._evspot = evspot
        self._approvals = approvals
        self._tools = tools
        self._ttl_seconds = ttl_seconds
        self._retention_days = retention_days
        self._logger = logger
        self._clock = clock

    async def handle(self, driver: Any, conversation_id: str, request_id: str, text: str, state: dict[str, Any], context: dict[str, Any]) -> AutoBookingReply | None:
        """The reply when this message is for booking, else None and the turn goes on as usual. Changes `state`."""
        car_id = context.get("selectedCarId")
        now = from_ms(self._clock())
        if asks_something_else(text):
            return None
        pending = state.get("pendingBooking")
        if pending and to_ms(now) - to_ms(pending["at"]) > _PENDING_MS:
            state.pop("pendingBooking", None)
            pending = None
        day = read_date(text, now.astimezone(_IST).date())
        minute = read_time(text)
        # "My favorite station" is never the nearest or map-selected one, nor a number in some other list.
        favorites = asks_for_favorites(text)
        named = self._named(text, state, now, by_number=not favorites)
        # A bare number answers "which station?".
        if not named and pending and (number := _NUMBER.match(text)):
            named = next(({"stationId": r["stationId"], "name": r["name"]} for r in state["lastResults"] if r["position"] == int(number[1])), None)
        selected = None if favorites else state.get("selectedStation")
        station = named or ({"stationId": selected["stationId"], "name": selected["name"]} if selected else None)

        if day is None or minute is None:
            # Not a new date and time. It may be the station we asked for.
            # Only a message that is about the station answers: "what does it cost?" must not book.
            answers = named or (station and points_at_selection(text))
            if not pending or not answers or day is not None or minute is not None:
                return None
            day, minute = pending["date"], pending["minute"]
        if isinstance(minute, str):
            return AutoBookingReply('Do you mean am or pm? Say the date and time again, for example "tomorrow at 5 pm".', "clarification")
        if minute % 60:
            return AutoBookingReply("Slots start on the hour. Which hour would you like?", "clarification")
        if station is None:
            state["pendingBooking"] = {"date": day, "minute": minute, "at": now}
            return await self._ask_station(driver, request_id, state, context, f"{day} at {time_text(minute)}", now, favorites)
        if not car_id:
            state["pendingBooking"] = {"date": day, "minute": minute, "at": now}
            return AutoBookingReply('Select your car first, then say "book it".', "clarification")

        state.pop("pendingBooking", None)
        try:
            return await self._book(driver, conversation_id, request_id, station, car_id, day, minute, now)
        except AppError as e:
            return AutoBookingReply(f"{e.message} Nothing was booked.")
        except Exception as e:
            self._logger.warn("Automatic booking failed", {"requestId": request_id, "err": str(e)})
            return AutoBookingReply("I could not finish that booking. Check My bookings before trying again.", "fallback")

    async def _ask_station(self, driver: Any, request_id: str, state: dict[str, Any], context: dict[str, Any], when: str, now: datetime, favorites: bool) -> AutoBookingReply:
        """Lists the nearest stations that fit the car, or the driver's favorites if that is what they asked for, so the driver can pick one by number. Nothing is booked yet."""
        ctx = ToolContext(driver=driver, request_id=request_id, selected_car_id=context.get("selectedCarId"), location=context.get("location"), favorites_only=favorites)
        found = await self._tools.execute("find_compatible_stations", {}, ctx)
        rows = shown_stations(found["data"]) if found["ok"] else []
        if not rows:
            why = "" if found["ok"] else f"{found['error']['message']} "
            if found["ok"] and favorites:
                why = f"{' '.join(found['data']['unmet']['reasons'])} "
            return AutoBookingReply(f"{why}Which station should I book on {when}? Select it on the map.", "clarification")
        state["lastResults"] = [{"position": r["position"], "stationId": r["stationId"], "name": r["name"]} for r in rows]
        state["lastResultsAt"] = now
        state.pop("lastSlots", None)
        listed = "\n".join(f"{r['position']}. {r['name']}" for r in rows)
        which = "your favorites" if favorites else "the nearest"
        return AutoBookingReply(
            f"Which station should I book on {when}? These are {which} that fit your car:\n{listed}\nReply with the number. Nothing is booked yet.",
            "clarification",
            cards_for([ExecutedTool("find_compatible_stations", {}, True, data=found["data"], station_names={})]),
        )

    def _named(self, text: str, state: dict[str, Any], now: datetime, by_number: bool = True) -> dict[str, str] | None:
        """The station the message itself names, by name or by its number in the list."""
        lowered = text.lower()
        hits = [r for r in state["lastResults"] if r["name"].lower() in lowered]
        if len(hits) != 1:
            if not by_number:
                return None
            plan = plan_references(detect_list_references(without_when(text)), state, now, RESULTS_MAX_AGE_MS)
            if not plan or plan.get("problem") or len(plan["positions"]) != 1:
                return None
            hits = [r for r in state["lastResults"] if r["position"] == plan["positions"][0]]
        return {"stationId": hits[0]["stationId"], "name": hits[0]["name"]} if hits else None

    async def _book(self, driver: Any, conversation_id: str, request_id: str, station: dict[str, str], car_id: str, day: str, minute: int, now: datetime) -> AutoBookingReply:
        when = f"{day} at {time_text(minute)}"
        listed = await self._evspot.booking_slots(driver.credentials, {"stationId": station["stationId"], "carId": car_id, "date": day}, request_id)
        found = next(
            ((c, s) for c in listed["chargers"] for s in c["slots"] if minute_of_day(s["startsAt"], listed["timeZone"]) == minute),
            None,
        )
        if not found:
            return AutoBookingReply(f"{station['name']} has no free slot on {when}. Nothing was booked. Name another time or station.")
        charger, slot = found
        params, params_hash = parse_booking_params(
            {"stationId": station["stationId"], "carId": car_id, "chargerIndex": charger["chargerIndex"], "startsAt": slot["startsAt"], "slotDate": listed["date"]}
        )
        action = await propose_locked(
            actions=self._actions,
            conversations=self._conversations,
            ttl_seconds=self._ttl_seconds,
            retention_days=self._retention_days,
            logger=self._logger,
            driver=driver,
            conversation_id=conversation_id,
            request_id=request_id,
            label="Automatic booking",
            check=lambda at: check_booking(self._evspot, driver, params, request_id, at),
            create=lambda display, times, at: self._actions.create(driver.user_id, conversation_id, {"params": params, "paramsHash": params_hash, "display": display, **times}, at),
            now=now,
        )
        done = (await self._approvals.approve(driver, conversation_id, str(action["_id"]), params_hash, request_id))["action"]
        where = f"{station['name']}, {charger['chargerId']}, {when}"
        if done["status"] == "succeeded":
            return AutoBookingReply(f"{where}. {done['result']['message']} The station will ask for your battery level when charging starts. To cancel, open My bookings.")
        if done["status"] == "outcome_unknown":
            return AutoBookingReply(f"I am still checking whether the booking for {where} went through. Check My bookings before trying again.")
        return AutoBookingReply((done.get("failure") or {}).get("message") or f"The booking for {where} did not go through.")
