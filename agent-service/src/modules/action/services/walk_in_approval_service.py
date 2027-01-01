"""
Approval and rejection of walk-in proposals. The driver's explicit approval (an HTTP call from the web app carrying the
proposal's params hash) is the only way a walk-in request is ever opened by this service:
  claim (atomic: this driver and conversation, a walk-in action, still proposed, before its deadline, the exact params hash)
  -> revalidate with EV Spot, with current data (car, station, connector, no walk-in in progress)
  -> POST /walk-ins once, with the action's durable key
  -> record the outcome, fenced by the claim.
It sends only what the stored action holds (its station and car) and the key. A request EV Spot accepts is only
`requested`: the station owner decides whether to accept it and which charger to reserve. Repeated or concurrent approvals
never send twice. An outcome that is not known is reconciled with the same key, never a new one.

This is the only holder of create_walk_in. Nothing the language model can reach is given it.
"""

from collections.abc import Callable
from typing import Any

from src.shared.constants.error_codes import ERROR_CODES
from src.shared.constants.messages import ACTION_MESSAGES, CONVERSATION_MESSAGES
from src.shared.constants.status_code import StatusCode
from src.shared.errors.app_error import AppError
from src.shared.utils.js import from_ms, parse_date, to_ms
from src.shared.utils.logger import ILogger

from ..action_constants import ACTION_CLAIM_LEASE_MS
from ..dtos.walk_in_action_dto import to_walk_in_action_dto
from ..models.pending_action import as_walk_in
from ..rules.walk_in_request_key import walk_in_request_key
from .approval_service import not_found, not_pending, session_expired
from .walk_in_check import inspect_walk_in
from .walk_in_errors import WALK_IN_FAILURE_TEXT, classify_walk_in_error

_STALE_REASONS = {"car": "CAR_UNAVAILABLE", "station": "STATION_UNAVAILABLE", "closed": "STATION_CLOSED", "connector": "CONNECTOR_MISMATCH"}


def _result_of(walk_in: dict[str, Any]) -> dict[str, Any]:
    """The EV Spot walk-in as the action stores it: its id and the status EV Spot reported, never anything inferred."""
    requested_at = parse_date(walk_in["requestedAt"])
    return {"walkInId": walk_in["id"], "walkInStatus": walk_in["status"], **({"requestedAt": requested_at} if requested_at else {})}


def _request(a: dict[str, Any]) -> dict[str, str]:
    return {"stationId": a["params"]["stationId"], "carId": a["params"]["carId"], "clientRequestId": walk_in_request_key(a)}


def _changed_request() -> AppError:
    return AppError(ACTION_MESSAGES.CHANGED, StatusCode.CONFLICT, ERROR_CODES.ACTION_CHANGED)


class WalkInApprovalService:
    def __init__(self, actions: Any, conversations: Any, evspot: Any, logger: ILogger, clock: Callable[[], float]):
        self._actions = actions
        self._conversations = conversations
        self._evspot = evspot
        self._logger = logger
        self._clock = clock

    async def approve(self, driver: Any, conversation_id: str, action_id: str, params_hash: str, request_id: str) -> dict[str, Any]:
        now = from_ms(self._clock())
        if not await self._conversations.find_owned(driver.user_id, conversation_id, now):
            raise not_found(CONVERSATION_MESSAGES.NOT_FOUND)
        await self._actions.expire_due(driver.user_id, conversation_id, now)
        await self._actions.recover_lost_claims(driver.user_id, conversation_id, now)

        # Walk-in actions only: a booking action is not this service's to claim, whatever its id and hash.
        claim = await self._actions.claim(driver.user_id, conversation_id, action_id, params_hash, request_id, now, ACTION_CLAIM_LEASE_MS, "walk_in")
        if claim["kind"] == "claimed":
            return {"action": to_walk_in_action_dto(await self._execute(driver, claim["action"], request_id))}

        a = claim["action"]
        if not a:
            raise not_found()
        status = a["status"]
        if status == "succeeded":
            return {"action": to_walk_in_action_dto(a), "replayed": True}
        if status == "approving":
            return {"action": to_walk_in_action_dto(a), "inProgress": True}
        if status == "outcome_unknown":
            # The driver tapped again, for the request they were shown: only this may send it after its deadline.
            if a["paramsHash"] != params_hash:
                raise _changed_request()
            return {"action": to_walk_in_action_dto(await self.reconcile(driver, a, request_id, driver_asked=True))}
        if status in ("stale", "failed_before_create"):
            return {"action": to_walk_in_action_dto(a)}
        if status == "proposed" and a["paramsHash"] != params_hash:
            raise _changed_request()
        raise not_pending()

    async def reject(self, driver: Any, conversation_id: str, action_id: str) -> dict[str, Any]:
        """proposed -> rejected. Repeating it returns the rejected action. Nothing is sent to EV Spot."""
        now = from_ms(self._clock())
        if not await self._conversations.find_owned(driver.user_id, conversation_id, now):
            raise not_found(CONVERSATION_MESSAGES.NOT_FOUND)
        await self._actions.expire_due(driver.user_id, conversation_id, now)
        rejected = await self._actions.reject(driver.user_id, conversation_id, action_id, now, "walk_in")
        if rejected:
            return to_walk_in_action_dto(rejected)
        a = await self._actions.find_owned(driver.user_id, action_id)
        if not a or a["kind"] != "walk_in" or str(a["conversationId"]) != conversation_id.lower():
            raise not_found()
        raise not_pending(ACTION_MESSAGES.NOT_REJECTABLE)

    async def reconcile_conversation(self, driver: Any, conversation_id: str, request_id: str | None = None) -> None:
        """Reconciles the conversation's unknown walk-in outcome, if any. Never raises: a failure leaves it unknown."""
        live = await self._actions.find_live(driver.user_id, conversation_id)
        if not live or live["status"] != "outcome_unknown" or live["kind"] != "walk_in":
            return
        try:
            await self.reconcile(driver, live, request_id)
        except Exception as e:
            self._logger.warn("Walk-in reconciliation failed; will retry on the next read", {"requestId": request_id, "actionId": str(live["_id"]), "err": str(e)})

    async def reconcile(self, driver: Any, a: dict[str, Any], request_id: str | None = None, driver_asked: bool = False) -> dict[str, Any]:
        """
        Resolves an unknown outcome, as the driver, for this exact action only. It never matches on station, car, time or
        status, never makes a new key, and never records a failure.
         1. A walk-in EV Spot lists under this action's own key: succeeded. A list without it proves nothing.
         2. Otherwise the same keyed request again. Made: succeeded. Anything else, a refusal included, stays unknown.
        Step 2 runs by itself (on a read) only before the proposal's deadline; after it, only when the driver taps again.
        """
        if a["status"] != "outcome_unknown":
            return a
        key = walk_in_request_key(a)
        found = next((w for w in await self._evspot.list_walk_ins(driver.credentials, request_id) if w.get("clientRequestId") == key), None)
        if found:
            return await self._succeeded(driver, a, found)
        if not driver_asked and self._clock() >= to_ms(a["expiresAt"]):
            return a
        try:
            created = await self._evspot.create_walk_in(driver.credentials, _request(a), request_id)
        except Exception as e:
            f = classify_walk_in_error(e)
            if not f:
                raise
            if f["kind"] == "session_expired":
                raise session_expired() from None
            self._logger.warn("Walk-in outcome still unknown after the same-key retry", {"requestId": request_id, "actionId": str(a["_id"]), "code": f["code"]})
            return a
        return await self._succeeded(driver, a, created["walkIn"])

    async def _succeeded(self, driver: Any, a: dict[str, Any], walk_in: dict[str, Any]) -> dict[str, Any]:
        action_id = str(a["_id"])
        done = await self._actions.resolve_unknown(driver.user_id, action_id, "succeeded", {"result": _result_of(walk_in)}, from_ms(self._clock()))
        self._logger.info("Walk-in outcome reconciled", {"actionId": action_id, "status": done["status"] if done else "already_resolved"})
        return as_walk_in(done or await self._actions.find_owned(driver.user_id, action_id) or a)

    async def _execute(self, driver: Any, a: dict[str, Any], request_id: str) -> dict[str, Any]:
        """Runs a claimed approval to its outcome. Every write is fenced by the claim (request_id)."""
        action_id = str(a["_id"])

        async def finish(to: str, outcome: dict[str, Any]) -> dict[str, Any]:
            done = await self._actions.finish(driver.user_id, action_id, request_id, to, outcome, from_ms(self._clock()))
            return as_walk_in(done or await self._actions.find_owned(driver.user_id, action_id) or a)

        def before_create(code: str, message: str | None = None) -> dict[str, Any]:
            return {"failure": {"stage": "before_create", "code": code, "message": message or WALK_IN_FAILURE_TEXT.get(code) or code}}

        async def give_back() -> None:
            await self._actions.release_claim(driver.user_id, action_id, request_id)

        # 1. Revalidate with current EV Spot data (never the proposal's snapshot). Nothing has been sent yet. An owner who now
        #    reports busy or offline stops it. No recorded free charger is only a warning the driver already saw.
        try:
            r = await inspect_walk_in(self._evspot, driver, a["params"], request_id, from_ms(self._clock()))
            if not r["ok"]:
                if r["reason"] == "active":
                    return await finish("failed_before_create", before_create("ALREADY_ACTIVE"))
                return await finish("stale", before_create(_STALE_REASONS[r["reason"]]))
            fresh = r["display"]
        except Exception as e:
            f = classify_walk_in_error(e)
            if f and f["kind"] == "session_expired":
                await give_back()
                raise session_expired() from None
            if f and f["kind"] == "refused":
                return await finish("failed_before_create", before_create(f["code"], f["message"]))
            if f and f["kind"] == "unknown":
                return await finish("failed_before_create", before_create("UPSTREAM_UNAVAILABLE"))
            try:
                await give_back()
            except Exception:
                pass
            raise
        # The driver approved the price they were shown: a different one is a different request, to be reviewed again.
        if fresh["tariffPaisePerKwh"] != (a.get("display") or {}).get("tariffPaisePerKwh"):
            return await finish("stale", before_create("DETAILS_CHANGED"))

        # 2. The one write: the stored station and car, and the action's durable key. Nothing else goes out.
        try:
            created = await self._evspot.create_walk_in(driver.credentials, _request(a), request_id)
        except Exception as e:
            f = classify_walk_in_error(e)
            if f and f["kind"] == "session_expired":
                await give_back()
                raise session_expired() from None
            if f and f["kind"] == "refused":
                return await finish("failed_before_create", before_create(f["code"], f["message"]))
            if f and f["kind"] == "unknown":
                self._logger.warn("Walk-in outcome unknown; will reconcile", {"requestId": request_id, "actionId": action_id, "code": f["code"]})
                return await finish("outcome_unknown", {"failure": {"stage": "after_unknown", "code": f["code"]}})
            raise  # never give the claim back once the request may have gone out
        walk_in = created["walkIn"]
        self._logger.info("Walk-in approved and requested", {"requestId": request_id, "actionId": action_id, "walkInId": walk_in["id"], "status": walk_in["status"], "replayed": created["replayed"]})
        return await finish("succeeded", {"result": _result_of(walk_in)})
