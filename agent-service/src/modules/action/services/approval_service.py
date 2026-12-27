"""
Approval and rejection of booking proposals. The driver's explicit approval (an HTTP call from the web app carrying the
proposal's params hash) is the only way a booking is ever created by this service:
  claim (atomic: this driver and conversation, still proposed, before its deadline, the exact params hash)
  -> revalidate with EV Spot (car, slot still listed, quote unchanged, wallet covers the fee)
  -> POST /bookings once, with the action id as EV Spot's idempotency key
  -> record the outcome, fenced by the claim.
Repeated or concurrent approvals never send twice: one claim wins, the others see the stored state. An outcome that is not
known is reconciled with EV Spot, never sent again as a new request.

This is the only holder of create_booking. Nothing the language model can reach is given it.
"""

from collections.abc import Callable
from typing import Any

from src.shared.constants.error_codes import ERROR_CODES
from src.shared.constants.messages import ACTION_MESSAGES, AUTH_MESSAGES, CONVERSATION_MESSAGES
from src.shared.constants.status_code import StatusCode
from src.shared.errors.app_error import AppError
from src.shared.utils.js import from_ms, to_ms
from src.shared.utils.logger import ILogger

from ..action_constants import ACTION_CLAIM_LEASE_MS
from ..dtos.action_dto import to_action_dto
from ..models.pending_action import as_booking
from .booking_check import check_booking
from .booking_errors import FAILURE_TEXT, classify_booking_error
from .reconcile_service import request_key_of, result_of


def not_found(message: str = ACTION_MESSAGES.NOT_FOUND) -> AppError:
    return AppError(message, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND)


def not_pending(message: str = ACTION_MESSAGES.NOT_PENDING) -> AppError:
    return AppError(message, StatusCode.CONFLICT, ERROR_CODES.ACTION_NOT_PENDING)


def session_expired() -> AppError:
    return AppError(AUTH_MESSAGES.NOT_AUTHENTICATED, StatusCode.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED)


# The parts of the quote whose change means the driver would be approving something other than what they saw.
_SHOWN = ("chargerId", "bookingFeePaise", "tariffPaisePerKwh", "energyKwh")


def _changed(shown: dict[str, Any] | None, now: dict[str, Any]) -> bool:
    return not shown or any(shown.get(k) != now.get(k) for k in _SHOWN)


def _create_request(params: dict[str, Any], key: str) -> dict[str, Any]:
    fields = ("stationId", "carId", "startsAt", "socCurrent", "socTarget", "chargerIndex")
    return {**{k: params[k] for k in fields if k in params}, "clientRequestId": key}


class ApprovalService:
    def __init__(self, actions: Any, conversations: Any, evspot: Any, reconciler: Any, logger: ILogger, clock: Callable[[], float]):
        self._actions = actions
        self._conversations = conversations
        self._evspot = evspot
        self._reconciler = reconciler
        self._logger = logger
        self._clock = clock

    async def approve(self, driver: Any, conversation_id: str, action_id: str, params_hash: str, request_id: str) -> dict[str, Any]:
        """{"action", "replayed"?, "inProgress"?}"""
        now = from_ms(self._clock())
        if not await self._conversations.find_owned(driver.user_id, conversation_id, now):
            raise not_found(CONVERSATION_MESSAGES.NOT_FOUND)
        await self._actions.expire_due(driver.user_id, conversation_id, now)
        await self._actions.recover_lost_claims(driver.user_id, conversation_id, now)

        # Booking actions only: a walk-in action is not this service's to claim, whatever its id and hash.
        claim = await self._actions.claim(driver.user_id, conversation_id, action_id, params_hash, request_id, now, ACTION_CLAIM_LEASE_MS, "booking")
        if claim["kind"] == "claimed":
            return {"action": to_action_dto(await self._execute(driver, claim["action"], request_id))}

        a = claim["action"]
        if not a:
            raise not_found()
        status = a["status"]
        if status == "succeeded":
            return {"action": to_action_dto(a), "replayed": True}
        if status == "approving":
            return {"action": to_action_dto(a), "inProgress": True}
        if status == "outcome_unknown":
            return {"action": to_action_dto(await self.reconcile(driver, a, request_id))}
        if status in ("stale", "failed_before_create"):
            return {"action": to_action_dto(a)}
        if status == "proposed" and a["paramsHash"] != params_hash:
            raise AppError(ACTION_MESSAGES.CHANGED, StatusCode.CONFLICT, ERROR_CODES.ACTION_CHANGED)
        raise not_pending()  # for a proposal: its deadline passed between the expiry sweep and the claim

    async def reconcile_conversation(self, driver: Any, conversation_id: str, request_id: str | None = None) -> None:
        """Reconciles the conversation's unknown outcome, if any. Never raises: a failure leaves it unknown."""
        live = await self._actions.find_live(driver.user_id, conversation_id)
        # A walk-in's unknown outcome is not reconciled with booking calls.
        if not live or live["status"] != "outcome_unknown" or live["kind"] != "booking":
            return
        try:
            await self.reconcile(driver, live, request_id)
        except Exception as e:
            self._logger.warn("Reconciliation failed; will retry on the next read", {"requestId": request_id, "actionId": request_key_of(live), "err": str(e)})

    async def reconcile(self, driver: Any, a: dict[str, Any], request_id: str | None = None) -> dict[str, Any]:
        """
        Resolves an unknown outcome, as the driver. Never sends a new request: only the same key again, which EV Spot treats as
        the same request.
         1. A booking listed under the key: succeeded.
         2. Within the approval deadline: the same keyed request again (EV Spot returns the booking if it was made, with no
            second fee, or makes it once). Made: succeeded. Still unclear: stays unknown.
         3. Otherwise EV Spot is asked to close the key. Only its `closed` answer records failed_before_create. `created` is
            the booking. Anything else stays unknown: an empty list or elapsed time is never proof nothing will be made.
        """
        if a["status"] != "outcome_unknown":
            return a
        found = await self._reconciler.find_booking(driver, a, request_id)
        if found:
            return await self._reconciler.succeeded(driver, a, found)

        refusal = None
        if self._clock() < to_ms(a["expiresAt"]):
            try:
                created = await self._evspot.create_booking(driver.credentials, _create_request(a["params"], request_key_of(a)), request_id)
                return await self._reconciler.succeeded(driver, a, created["booking"])
            except Exception as e:
                f = classify_booking_error(e)
                if not f:
                    raise
                if f["kind"] != "refused":
                    return a  # still unclear
                refusal = {"code": f["code"], "message": f["message"]}  # an earlier attempt may still be running: ask EV Spot
        closed = await self._reconciler.close_key(driver, a, request_id)
        if closed["outcome"] == "closed":
            return await self._reconciler.not_created(driver, a, refusal)
        if closed["outcome"] == "created":
            booking = closed.get("booking") or await self._reconciler.find_booking(driver, a, request_id)
            if booking:
                return await self._reconciler.succeeded(driver, a, booking)
        return a  # in_progress or unprovable: not known yet

    async def reject(self, driver: Any, conversation_id: str, action_id: str) -> dict[str, Any]:
        """proposed -> rejected. Repeating it returns the rejected action. Nothing is sent to EV Spot."""
        now = from_ms(self._clock())
        if not await self._conversations.find_owned(driver.user_id, conversation_id, now):
            raise not_found(CONVERSATION_MESSAGES.NOT_FOUND)
        await self._actions.expire_due(driver.user_id, conversation_id, now)
        rejected = await self._actions.reject(driver.user_id, conversation_id, action_id, now, "booking")
        if rejected:
            return to_action_dto(rejected)
        a = await self._actions.find_owned(driver.user_id, action_id)
        # Another kind's action is not found here, as another driver's or another conversation's is.
        if not a or a["kind"] != "booking" or str(a["conversationId"]) != conversation_id.lower():
            raise not_found()
        raise not_pending(ACTION_MESSAGES.NOT_REJECTABLE)

    async def _execute(self, driver: Any, a: dict[str, Any], request_id: str) -> dict[str, Any]:
        """Runs a claimed approval to its outcome. Every write is fenced by the claim (request_id)."""
        action_id = request_key_of(a)

        async def finish(to: str, outcome: dict[str, Any]) -> dict[str, Any]:
            done = await self._actions.finish(driver.user_id, action_id, request_id, to, outcome, from_ms(self._clock()))
            return as_booking(done or await self._actions.find_owned(driver.user_id, action_id) or a)

        def before_create(code: str, message: str | None = None) -> dict[str, Any]:
            return {"failure": {"stage": "before_create", "code": code, "message": message or FAILURE_TEXT.get(code) or code}}

        # 1. Revalidate. Nothing has been sent yet, so every failure here is definitely before creation.
        try:
            now = await check_booking(self._evspot, driver, a["params"], request_id, from_ms(self._clock()))
        except Exception as e:
            if isinstance(e, AppError):
                if e.code == ERROR_CODES.SLOT_UNAVAILABLE:
                    return await finish("stale", before_create("SLOT_UNAVAILABLE"))
                if e.code == ERROR_CODES.NOT_FOUND:
                    return await finish("stale", before_create("DETAILS_CHANGED", e.message))
            f = classify_booking_error(e)
            if f and f["kind"] == "session_expired":
                await self._actions.release_claim(driver.user_id, action_id, request_id)
                raise session_expired() from None
            if f and f["kind"] == "refused":
                return await finish("failed_before_create", before_create(f["code"], f["message"]))
            if f and f["kind"] == "unknown":
                return await finish("failed_before_create", before_create("UPSTREAM_UNAVAILABLE"))
            # Unexpected (a bug or the database): nothing was sent, so the claim is given back and the error surfaces.
            try:
                await self._actions.release_claim(driver.user_id, action_id, request_id)
            except Exception:
                pass
            raise
        if _changed(a.get("display"), now):
            return await finish("stale", before_create("DETAILS_CHANGED"))
        if now.get("walletBalancePaise", 0) < now.get("bookingFeePaise", 0):
            return await finish("failed_before_create", before_create("INSUFFICIENT_BALANCE"))

        # 2. The one write, with the action id as EV Spot's idempotency key.
        try:
            created = await self._evspot.create_booking(driver.credentials, _create_request(a["params"], action_id), request_id)
        except Exception as e:
            f = classify_booking_error(e)
            if f and f["kind"] == "session_expired":
                await self._actions.release_claim(driver.user_id, action_id, request_id)
                raise session_expired() from None
            if f and f["kind"] == "refused":
                return await finish("failed_before_create", before_create(f["code"], f["message"]))
            if f and f["kind"] == "unknown":
                self._logger.warn("Booking outcome unknown; will reconcile", {"requestId": request_id, "actionId": action_id, "code": f["code"]})
                return await finish("outcome_unknown", {"failure": {"stage": "after_unknown", "code": f["code"]}})
            # Unexpected after the request may have gone out: never give the claim back. The lease turns it into
            # outcome_unknown and it is reconciled.
            raise
        self._logger.info("Booking approved and created", {"requestId": request_id, "actionId": action_id, "bookingId": created["booking"]["id"], "replayed": created["replayed"]})
        return await finish("succeeded", {"result": result_of(created["booking"])})
