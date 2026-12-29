"""
The driver's conversations with the assistant. Every call is for the verified driver and goes through the driver-scoped
repositories: another driver's conversation is "not found". A turn runs under the conversation's lock, and a repeated send
(same clientMessageId) returns the stored answer instead of running again.
"""

from __future__ import annotations

import asyncio
import builtins
import uuid
from collections.abc import Callable
from datetime import timedelta
from typing import Any

from src.modules.action.dtos.any_action_dto import to_any_action_dto
from src.modules.action.services.auto_booking_service import AutoBookingReply
from src.modules.agent.orchestration.booking_rejection import owner_decision_notice
from src.modules.agent.orchestration.orchestrator import TurnAbort, TurnInput, TurnResult
from src.modules.agent.orchestration.station_names import named_stations, refer_by_number
from src.shared.constants.error_codes import ERROR_CODES
from src.shared.constants.messages import ACTION_MESSAGES, AUTH_MESSAGES, CONVERSATION_MESSAGES
from src.shared.constants.status_code import StatusCode
from src.shared.errors.app_error import AppError
from src.shared.utils.js import from_ms, now_utc, to_ms
from src.shared.utils.logger import ILogger
from src.shared.utils.turn_deadline import with_turn_deadline

from ..dtos.conversation_dto import to_conversation_dto, to_message_dto
from ..models.retention import MAX_CONVERSATIONS_PER_DRIVER, MAX_MESSAGES_PER_CONVERSATION, expiry_from
from .state_mapping import to_db_state, to_ref_state

# The turn lock outlives the turn's own deadline by this much, so a running turn never loses it to a newcomer.
_LOCK_MARGIN_MS = 30_000
_PAGE = 50
# Booking actions returned with a conversation: the live one and the most recent finished ones.
_ACTIONS_SHOWN = 5


def _not_found() -> AppError:
    return AppError(CONVERSATION_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND)


def _busy() -> AppError:
    return AppError(CONVERSATION_MESSAGES.BUSY, StatusCode.CONFLICT, ERROR_CODES.CONVERSATION_BUSY)


def _title_from(text: str) -> str:
    return f"{text[:59].rstrip()}…" if len(text) > 60 else text


class ConversationService:
    def __init__(
        self,
        conversations: Any,
        messages: Any,
        tools: Any,
        actions: Any,
        orchestrator: Any,
        evspot: Any,
        retention_days: int,
        history_messages: int,
        turn_timeout_ms: int,
        logger: ILogger,
        clock: Callable[[], float],
        reconciler: Any = None,
        owner: Any = None,
        auto_booking: Any = None,
    ):
        """
        `reconciler` checks an unknown booking outcome with EV Spot when the conversation is read; `owner` finds out whether
        the station rejected or cancelled a booking the agent sent. Both optional for apps built without actions.
        """
        self._conversations = conversations
        self._messages = messages
        self._tools = tools
        self._actions = actions
        self._orchestrator = orchestrator
        self._evspot = evspot
        self._retention_days = retention_days
        self._history_messages = history_messages
        self._turn_timeout_ms = turn_timeout_ms
        self._logger = logger
        self._clock = clock
        self._reconciler = reconciler
        self._owner = owner
        self._auto_booking = auto_booking

    async def create(self, driver: Any) -> dict[str, Any]:
        now = from_ms(self._clock())
        if await self._conversations.count_active(driver.user_id, now) >= MAX_CONVERSATIONS_PER_DRIVER:
            raise AppError(CONVERSATION_MESSAGES.TOO_MANY, StatusCode.CONFLICT, ERROR_CODES.TOO_MANY_CONVERSATIONS)
        return to_conversation_dto(await self._conversations.create(driver.user_id, now, expiry_from(now, self._retention_days)))

    async def list(self, driver: Any, limit: int) -> builtins.list[dict[str, Any]]:
        return [to_conversation_dto(c) for c in await self._conversations.list_owned(driver.user_id, limit, from_ms(self._clock()))]

    async def get(self, driver: Any, conversation_id: str, before: str | None = None) -> dict[str, Any]:
        """
        The conversation, a page of messages, and its booking and walk-in actions. Reading also brings the actions up to date:
        proposals past their deadline become expired, an approval whose claim lease ran out becomes outcome_unknown, and an
        unknown outcome is reconciled with EV Spot.
        """
        now = from_ms(self._clock())
        c = await self._conversations.find_owned(driver.user_id, conversation_id, now)
        if not c:
            raise _not_found()
        # The station's decision, if it is new, goes into the chat before the messages are read.
        owner_text = await self._new_owner_decision_text(driver, conversation_id, str(uuid.uuid4()))
        if owner_text:
            await self._messages.insert_assistant(
                driver.user_id,
                conversation_id,
                {
                    "text": owner_text,
                    "cards": [],
                    "meta": {"preRouted": "owner_decision"},
                    "requestId": str(uuid.uuid4()),
                    "expiresAt": expiry_from(now, self._retention_days),
                },
            )
        messages = await self._messages.list_page(driver.user_id, conversation_id, _PAGE, before, now)
        await self._actions.expire_due(driver.user_id, conversation_id, now)
        await self._actions.recover_lost_claims(driver.user_id, conversation_id, now)
        # An unknown outcome is checked with EV Spot as the driver (never sent again as a new booking).
        if self._reconciler:
            await self._reconciler.reconcile_conversation(driver, conversation_id)
        actions = await self._actions.list_for_conversation(driver.user_id, conversation_id, _ACTIONS_SHOWN)
        return {"conversation": to_conversation_dto(c), "messages": [to_message_dto(m) for m in messages], "actions": [to_any_action_dto(a) for a in actions]}

    async def delete(self, driver: Any, conversation_id: str) -> None:
        """
        Deletes the conversation, its messages, tool records and actions now. A proposal is cancelled first. While a request is
        being approved, or its outcome is unknown, the conversation is not deleted (409 ACTION_IN_PROGRESS).
        """
        now = from_ms(self._clock())
        if not await self._conversations.find_owned(driver.user_id, conversation_id, now):
            raise _not_found()
        # An approval whose claim was lost counts as unknown, never as gone.
        await self._actions.recover_lost_claims(driver.user_id, conversation_id, now)
        if (await self._actions.cancel_for_conversation(driver.user_id, conversation_id, now))["blocked"]:
            raise AppError(ACTION_MESSAGES.DELETE_BLOCKED, StatusCode.CONFLICT, ERROR_CODES.ACTION_IN_PROGRESS)
        if not await self._conversations.delete_owned(driver.user_id, conversation_id):
            raise _not_found()
        await asyncio.gather(
            self._messages.delete_for_conversation(driver.user_id, conversation_id),
            self._tools.delete_for_conversation(driver.user_id, conversation_id),
            self._actions.delete_for_conversation(driver.user_id, conversation_id),
        )

    async def select_station(self, driver: Any, conversation_id: str, station_id: str, request_id: str | None = None) -> dict[str, Any]:
        """Records the station selected on the map, after EV Spot confirms the driver can use it."""
        now = from_ms(self._clock())
        if not await self._conversations.find_owned(driver.user_id, conversation_id, now):
            raise _not_found()
        station = await self._usable_station(driver, station_id, request_id)
        if not station:
            raise AppError(CONVERSATION_MESSAGES.STATION_UNAVAILABLE, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND)
        updated = await self._conversations.set_selected_station(driver.user_id, conversation_id, station, now)
        if not updated:
            raise _busy()
        return to_conversation_dto(updated)

    async def turn(self, driver: Any, conversation_id: str, body: Any, request_id: str | None = None) -> dict[str, Any]:
        """`body` is the validated message request: text, inputMode, clientMessageId, context."""
        request_id = request_id or str(uuid.uuid4())
        user_id = driver.user_id
        now = from_ms(self._clock())
        conv = await self._conversations.find_owned(user_id, conversation_id, now)
        if not conv:
            raise _not_found()

        replay = await self._replay_if_answered(driver, conversation_id, body.clientMessageId, conv)
        if replay:
            return replay
        if conv["status"] != "active":
            raise AppError(CONVERSATION_MESSAGES.CLOSED, StatusCode.CONFLICT, ERROR_CODES.CONVERSATION_CLOSED)

        lock_until = now + timedelta(milliseconds=self._turn_timeout_ms + _LOCK_MARGIN_MS)
        locked = await self._conversations.acquire_turn_lock(user_id, conversation_id, request_id, lock_until, now)
        if not locked:
            # Another turn holds the lock, or the conversation closed or expired in the meantime.
            if await self._conversations.find_owned(user_id, conversation_id):
                raise _busy()
            raise _not_found()

        user_message: dict[str, Any] | None = None
        try:
            # Re-check under the lock: a copy of this send may have been answered between the check above and the lock.
            late = await self._replay_if_answered(driver, conversation_id, body.clientMessageId, locked)
            if late:
                return late

            expires_at = expiry_from(now, self._retention_days)
            user_message, created = await self._messages.upsert_user_message(
                user_id,
                conversation_id,
                {"clientMessageId": body.clientMessageId, "text": body.text, "inputMode": body.inputMode, "requestId": request_id, "expiresAt": expires_at},
            )
            if not created:
                await self._messages.set_user_status(user_id, conversation_id, user_message["_id"], "processing")

            context = body.context
            state = to_ref_state(locked.get("state"))
            if context.selectedStationId is None and "selectedStationId" in context.model_fields_set:
                # The map has nothing selected: forget the earlier selection now (not only when the turn finishes, so that a
                # turn that fails still leaves it cleared), and for this turn's references.
                if state.pop("selectedStation", None):
                    await self._conversations.clear_selected_station(user_id, conversation_id, request_id)
            elif context.selectedStationId and context.selectedStationId != (state.get("selectedStation") or {}).get("stationId"):
                chosen = context.selectedStationId
                station = await with_turn_deadline(self._turn_timeout_ms, lambda: self._usable_station(driver, chosen, request_id))
                if station:
                    state["selectedStation"] = station
            history = [{"role": m["role"], "text": m["text"]} for m in await self._messages.recent_exchanges(user_id, conversation_id, self._history_messages, now)]
            pending_action, latest_action = await self._action_context_for(driver, conversation_id, now)

            # A decision the station made since the driver last looked comes first in this reply (recorded once).
            owner_text = await self._new_owner_decision_text(driver, conversation_id, request_id)
            declined = await self._declined_station_ids(driver, conversation_id)
            hints: dict[str, Any] = {}
            if context.selectedCarId:
                hints["selectedCarId"] = context.selectedCarId
            if context.location:
                hints["location"] = {"lat": context.location.lat, "lng": context.location.lng}
            said, unclear = await self._by_station_number(driver, body.text, state, now, request_id)
            booked = None
            if unclear:
                booked = AutoBookingReply(unclear, "clarification")
            elif self._auto_booking:
                booked = await self._auto_booking.handle(driver, conversation_id, request_id, said, state, hints)
            if booked:
                result = TurnResult(
                    outcome=booked.outcome,
                    text=booked.text,
                    state=state,
                    cards=booked.cards,
                    meta={"preRouted": "auto_booking", "llmCalls": 0, "toolCalls": [], "retryUsed": False, "latencyMs": self._clock() - to_ms(now)},
                )
            else:
                result = await self._orchestrator.run(
                    TurnInput(
                        driver=driver,
                        request_id=request_id,
                        user_text=said,
                        context=hints,
                        state=state,
                        history=history,
                        deadline=to_ms(now) + self._turn_timeout_ms,
                        pending_action=pending_action,
                        latest_action=latest_action,
                        declined_station_ids=declined or None,
                    )
                )

            meta = {**result.meta, "outcome": result.outcome}
            assistant = await self._messages.insert_assistant(
                user_id,
                conversation_id,
                {
                    "replyToMessageId": user_message["_id"],
                    "text": f"{owner_text}\n\n{result.text}" if owner_text else result.text,
                    "cards": result.cards,
                    "meta": meta,
                    "requestId": request_id,
                    "expiresAt": expires_at,
                },
            )
            await self._tools.insert_many(user_id, conversation_id, user_message["_id"], result.tool_records, expires_at)
            await self._messages.set_user_status(user_id, conversation_id, user_message["_id"], "answered")
            user_message["status"] = "answered"

            change = {
                "state": to_db_state(result.state, locked.get("state"), now_utc()),
                "addedMessages": 2 if created else 1,
                "lastMessageAt": from_ms(self._clock()),
                "expiresAt": expires_at,
                "closeAtMessages": MAX_MESSAGES_PER_CONVERSATION,
                **({"title": _title_from(body.text)} if locked["messageCount"] == 0 else {}),
            }
            done = await self._conversations.complete_turn(user_id, conversation_id, request_id, change)
            if not done:
                self._logger.warn("Turn finished after its lock expired; conversation state not updated", {"requestId": request_id})
            # Retention covers everything in the conversation: moved forward together on every turn.
            await asyncio.gather(
                self._messages.extend_retention(user_id, conversation_id, expires_at),
                self._tools.extend_retention(user_id, conversation_id, expires_at),
                self._actions.extend_retention(user_id, conversation_id, expires_at),
            )

            m = result.meta
            self._logger.info(
                "Agent turn",
                {
                    "requestId": request_id,
                    "outcome": result.outcome,
                    "llmCalls": m["llmCalls"],
                    "tools": [f"{t['tool']}:{'ok' if t['ok'] else t.get('errorCode')}" for t in m["toolCalls"]],
                    "latencyMs": m["latencyMs"],
                    "stopReason": m.get("stopReason"),
                },
            )
            return {
                "conversation": to_conversation_dto(done or locked),
                "userMessage": to_message_dto(user_message),
                "assistantMessage": to_message_dto(assistant),
                "outcome": result.outcome,
                "replayed": False,
                "meta": {
                    "llmCalls": m["llmCalls"],
                    "toolCalls": [{"tool": t["tool"], "ok": t["ok"]} for t in m["toolCalls"]],
                    "retryUsed": m["retryUsed"],
                    **({"stopReason": m["stopReason"]} if m.get("stopReason") else {}),
                    "latencyMs": m["latencyMs"],
                },
            }
        except Exception as e:
            if user_message:
                try:
                    await self._messages.set_user_status(user_id, conversation_id, user_message["_id"], "failed")
                except Exception:
                    pass
            if isinstance(e, TurnAbort):
                if e.kind == "session_expired":
                    raise AppError(AUTH_MESSAGES.NOT_AUTHENTICATED, StatusCode.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED) from None
                self._logger.warn("Model unavailable for a turn", {"requestId": request_id, "reason": str(e)})
                raise AppError(CONVERSATION_MESSAGES.LLM_UNAVAILABLE, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.LLM_UNAVAILABLE) from None
            raise
        finally:
            try:
                await self._conversations.release_turn_lock(user_id, conversation_id, request_id)
            except Exception:
                pass

    async def _replay_if_answered(self, driver: Any, conversation_id: str, client_message_id: str, conv: dict[str, Any]) -> dict[str, Any] | None:
        """The stored answer to a send that was already answered, or None."""
        existing = await self._messages.find_by_client_message_id(driver.user_id, conversation_id, client_message_id)
        if not existing:
            return None
        reply = await self._messages.find_reply_to(driver.user_id, conversation_id, existing["_id"])
        if not reply:
            return None
        return {
            "conversation": to_conversation_dto(conv),
            "userMessage": to_message_dto(existing),
            "assistantMessage": to_message_dto(reply),
            "outcome": (reply.get("meta") or {}).get("outcome") or "answered",
            "replayed": True,
            "meta": {"llmCalls": 0, "toolCalls": [], "retryUsed": False, "latencyMs": 0},
        }

    async def _action_context_for(self, driver: Any, conversation_id: str, now: Any) -> tuple[dict[str, str] | None, dict[str, str] | None]:
        """
        (pending, latest): the latest action in this conversation, kind and status only, and whether it is one waiting on the
        driver or being sent or checked. A read only: a turn never moves an action, so the state is read as expiry and lost
        claim recovery would leave it.
        """
        rows = await self._actions.list_for_conversation(driver.user_id, conversation_id, 1)
        if not rows:
            return None, None
        latest = rows[0]
        status = latest["status"]
        if status == "proposed" and latest["expiresAt"] <= now:
            status = "expired"
        elif status == "approving" and latest.get("claim") and latest["claim"]["leaseUntil"] <= now:
            status = "outcome_unknown"
        walk_in_status = (latest.get("result") or {}).get("walkInStatus") if latest["kind"] == "walk_in" else None
        summary = {"kind": latest["kind"], "status": status, **({"walkInStatus": walk_in_status} if walk_in_status else {})}
        pending = {"kind": latest["kind"], "status": status} if status in ("proposed", "approving", "outcome_unknown") else None
        return pending, summary

    async def _declined_station_ids(self, driver: Any, conversation_id: str) -> builtins.list[str]:
        """The stations whose owner declined a booking the driver made in this conversation (from the stored actions)."""
        actions = await self._actions.list_for_conversation(driver.user_id, conversation_id, 20)
        ids = [a["params"]["stationId"] for a in actions if a["kind"] == "booking" and (a.get("result") or {}).get("ownerDecision")]
        return list(dict.fromkeys(ids))

    async def _new_owner_decision_text(self, driver: Any, conversation_id: str, request_id: str) -> str | None:
        if not self._owner:
            return None
        booking = await self._owner.record_new_decision(driver, conversation_id, request_id)
        return owner_decision_notice(booking) if booking else None

    async def _by_station_number(self, driver: Any, text: str, state: dict[str, Any], now: Any, request_id: str | None) -> tuple[str, str | None]:
        """The message with a station's name read as its list number, or else a question when two stations share the name."""
        try:
            stations = await with_turn_deadline(self._turn_timeout_ms, lambda: self._evspot.map_stations(driver.credentials, request_id))
        except Exception as e:
            self._logger.warn("Could not read station names", {"requestId": request_id, "err": str(e)})
            return text, None
        named = named_stations(text, stations)
        twice = next((n for n in named if len(n["stations"]) > 1), None)
        if twice:
            return text, f"More than one station is called {twice['stations'][0]['name']}. Select the one you mean on the map."
        return (refer_by_number(text, named, state, now) if named else text), None

    async def _usable_station(self, driver: Any, station_id: str, request_id: str | None = None) -> dict[str, str] | None:
        """The station's display name if the driver can use it right now, according to EV Spot."""
        a = await self._evspot.charger_availability(driver.credentials, [station_id], None, request_id)
        s = next((x for x in a["stations"] if x["stationId"] == station_id), None)
        return {"stationId": station_id, "name": s["name"]} if s else None
