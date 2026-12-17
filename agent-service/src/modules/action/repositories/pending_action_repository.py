"""
Pending actions of every kind, always for one verified driver: every method takes the driver id and puts it in the query, so
another driver's action looks absent. Every state change is one conditional update whose filter names the allowed source
states (from the state machine), so of any number of requests racing for the same change exactly one wins, and a change the
machine does not allow is impossible. Changes that finish an approval are fenced by the claim's request id.
"""

from datetime import datetime, timedelta
from typing import Any

from bson import ObjectId
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from src.shared.utils.js import now_utc
from src.shared.utils.object_id import oid

from ..models.pending_action import COLLECTION, MAX_ACTION_HISTORY, validate_new_action
from ..rules.action_kinds import parse_action_result, result_kind_of
from ..rules.action_state import BLOCKING_STATUSES, assert_transition, is_live, sources_of


def _legal_sources(from_: list[str], to: str) -> list[str]:
    for f in from_:
        assert_transition(f, to)
    return [f for f in from_ if f in sources_of(to)]


def _update(to: str, extra: dict[str, Any], now: datetime, request_id: str | None = None) -> dict[str, Any]:
    set_ = {**extra.get("$set", {}), "status": to, "updatedAt": now_utc(), **({"live": True} if is_live(to) else {})}
    unset = {**extra.get("$unset", {}), **({} if is_live(to) else {"live": 1})}
    entry = {"status": to, "at": now, **({"requestId": request_id} if request_id else {})}
    return {"$set": set_, **({"$unset": unset} if unset else {}), "$push": {"history": {"$each": [entry], "$slice": -MAX_ACTION_HISTORY}}}


def _outcome_set(outcome: dict[str, Any]) -> dict[str, Any]:
    return {k: outcome[k] for k in ("result", "failure") if outcome.get(k)}


def _result_kind_filter(outcome: dict[str, Any]) -> dict[str, str]:
    """
    A result is checked strictly for the kind it carries an id for, and the update only applies to an action of that kind, so
    a booking result can never be written to a walk-in action, or the other way round.
    """
    result = outcome.get("result")
    if not result:
        return {}
    kind = result_kind_of(result)
    parse_action_result(kind, result)
    return {"kind": kind}


class PendingActionRepository:
    def __init__(self, database: Any):
        self._database = database

    @property
    def _actions(self) -> Any:
        return self._database.db[COLLECTION]

    async def create(self, driver_id: str, conversation_id: str, action: dict[str, Any], now: datetime | None = None) -> dict[str, Any]:
        """
        Inserts a proposal of either kind: {"kind": "created", "action"}, or {"kind": "live_exists"} when the conversation
        already has a live action (the unique index decides). Params that are not exactly the canonical, strictly valid params
        of the kind, or whose hash is not theirs, are refused before anything is stored.
        """
        now = now or now_utc()
        stamp = now_utc()
        request_id = action.get("requestId")
        doc = {
            "driverId": ObjectId(driver_id),
            "conversationId": ObjectId(conversation_id),
            "kind": action.get("kind") or "booking",
            "status": "proposed",
            "live": True,
            "params": dict(action["params"]),
            "paramsHash": action["paramsHash"],
            **({"display": dict(action["display"])} if action.get("display") else {}),
            "expiresAt": action["expiresAt"],
            "retainUntil": action["retainUntil"],
            "history": [{"status": "proposed", "at": now, **({"requestId": request_id} if request_id else {})}],
            "createdAt": stamp,
            "updatedAt": stamp,
        }
        validate_new_action(doc)
        try:
            await self._actions.insert_one(doc)
        except DuplicateKeyError:
            return {"kind": "live_exists"}
        return {"kind": "created", "action": doc}

    async def find_owned(self, driver_id: str, action_id: str) -> dict[str, Any] | None:
        _id = oid(action_id)
        return await self._actions.find_one({"_id": _id, "driverId": ObjectId(driver_id)}) if _id else None

    async def find_live(self, driver_id: str, conversation_id: str) -> dict[str, Any] | None:
        c = oid(conversation_id)
        return await self._actions.find_one({"driverId": ObjectId(driver_id), "conversationId": c, "live": True}) if c else None

    async def list_for_conversation(self, driver_id: str, conversation_id: str, limit: int) -> list[dict[str, Any]]:
        """Newest first."""
        c = oid(conversation_id)
        if not c:
            return []
        cursor = self._actions.find({"driverId": ObjectId(driver_id), "conversationId": c}).sort([("createdAt", -1), ("_id", -1)]).limit(limit)
        return await cursor.to_list()

    async def claim(
        self,
        driver_id: str,
        conversation_id: str,
        action_id: str,
        approved_hash: str,
        request_id: str,
        now: datetime,
        lease_ms: int,
        kind: str | None = None,
    ) -> dict[str, Any]:
        """
        The approval claim, in one atomic update: only a proposal of this driver and conversation, still `proposed`, not past
        its deadline, and whose params hash is the one the driver approved. Any number of simultaneous approvals: exactly one
        is "claimed"; the rest get "not_claimable" with the action as it now is. With `kind`, only an action of that kind.
        """
        _id, c = oid(action_id), oid(conversation_id)
        if not _id or not c:
            return {"kind": "not_claimable", "action": None}
        of_kind = {"kind": kind} if kind else {}
        driver = ObjectId(driver_id)
        claimed = await self._move(
            {"_id": _id, "driverId": driver, "conversationId": c, "expiresAt": {"$gt": now}, "paramsHash": approved_hash, **of_kind},
            "approving",
            ["proposed"],
            {"$set": {"claim": {"requestId": request_id, "claimedAt": now, "leaseUntil": now + timedelta(milliseconds=lease_ms)}}},
            now,
            request_id,
        )
        if claimed:
            return {"kind": "claimed", "action": claimed}
        return {"kind": "not_claimable", "action": await self._actions.find_one({"_id": _id, "driverId": driver, "conversationId": c, **of_kind})}

    async def release_claim(self, driver_id: str, action_id: str, request_id: str, now: datetime | None = None) -> dict[str, Any] | None:
        """EV Spot said 401 before anything was sent: the claim is given back (approving -> proposed). Only by its holder."""
        _id = oid(action_id)
        if not _id:
            return None
        return await self._move({"_id": _id, "driverId": ObjectId(driver_id), "claim.requestId": request_id}, "proposed", ["approving"], {"$unset": {"claim": 1}}, now or now_utc(), request_id)

    async def finish(self, driver_id: str, action_id: str, request_id: str, to: str, outcome: dict[str, Any] | None = None, now: datetime | None = None) -> dict[str, Any] | None:
        """
        Finishes an approval. Only the request that holds the claim can, so a request that was slow past its lease (and was
        recovered as outcome_unknown) cannot overwrite it.
        """
        _id = oid(action_id)
        if not _id:
            return None
        outcome = outcome or {}
        return await self._move(
            {"_id": _id, "driverId": ObjectId(driver_id), "claim.requestId": request_id, **_result_kind_filter(outcome)},
            to,
            ["approving"],
            {"$set": _outcome_set(outcome)},
            now or now_utc(),
            request_id,
        )

    async def resolve_unknown(self, driver_id: str, action_id: str, to: str, outcome: dict[str, Any] | None = None, now: datetime | None = None) -> dict[str, Any] | None:
        """Reconciliation: outcome_unknown -> succeeded | failed_before_create. Once."""
        _id = oid(action_id)
        if not _id:
            return None
        outcome = outcome or {}
        return await self._move({"_id": _id, "driverId": ObjectId(driver_id), **_result_kind_filter(outcome)}, to, ["outcome_unknown"], {"$set": _outcome_set(outcome)}, now or now_utc())

    async def record_owner_decision(self, driver_id: str, action_id: str, decision: dict[str, Any]) -> dict[str, Any] | None:
        """
        Records the station's decision on a booking the agent made, once. The action stays `succeeded`. Returns the action when
        this call recorded it, and None when it was already recorded or not found.
        """
        _id = oid(action_id)
        if not _id:
            return None
        set_: dict[str, Any] = {
            "result.ownerDecision": decision["ownerDecision"],
            "result.bookingStatus": decision["bookingStatus"],
            "result.refundedPaise": decision["refundedPaise"],
            "updatedAt": now_utc(),
        }
        if decision.get("ownerReason"):
            set_["result.ownerReason"] = decision["ownerReason"]
        return await self._actions.find_one_and_update(
            {"_id": _id, "driverId": ObjectId(driver_id), "kind": "booking", "status": "succeeded", "result.ownerDecision": {"$exists": False}},
            {"$set": set_},
            return_document=ReturnDocument.AFTER,
        )

    async def reject(self, driver_id: str, conversation_id: str, action_id: str, now: datetime | None = None, kind: str | None = None) -> dict[str, Any] | None:
        """proposed -> rejected. Repeating it returns the rejected action unchanged."""
        _id, c = oid(action_id), oid(conversation_id)
        if not _id or not c:
            return None
        filter_ = {"_id": _id, "driverId": ObjectId(driver_id), "conversationId": c, **({"kind": kind} if kind else {})}
        return await self._move(filter_, "rejected", ["proposed"], {}, now or now_utc()) or await self._actions.find_one({**filter_, "status": "rejected"})

    async def expire_due(self, driver_id: str, conversation_id: str, now: datetime | None = None) -> int:
        """Lazy expiry: proposals of this conversation past their deadline become `expired`."""
        c = oid(conversation_id)
        if not c:
            return 0
        now = now or now_utc()
        return await self._move_many({"driverId": ObjectId(driver_id), "conversationId": c, "expiresAt": {"$lte": now}}, "expired", ["proposed"], now)

    async def recover_lost_claims(self, driver_id: str, conversation_id: str, now: datetime | None = None) -> int:
        """
        A claim whose lease has ended belongs to a request that died or hung: the booking may or may not have been sent, so
        the action becomes `outcome_unknown` (and is reconciled, never retried).
        """
        c = oid(conversation_id)
        if not c:
            return 0
        now = now or now_utc()
        return await self._move_many({"driverId": ObjectId(driver_id), "conversationId": c, "claim.leaseUntil": {"$lte": now}}, "outcome_unknown", ["approving"], now)

    async def supersede_proposed(self, driver_id: str, conversation_id: str, now: datetime | None = None) -> int:
        """A new proposal replaces the conversation's current one. Never touches one being approved."""
        c = oid(conversation_id)
        return await self._move_many({"driverId": ObjectId(driver_id), "conversationId": c}, "superseded", ["proposed"], now or now_utc()) if c else 0

    async def cancel_for_conversation(self, driver_id: str, conversation_id: str, now: datetime | None = None) -> dict[str, Any]:
        """
        Before the conversation is deleted: its proposals are cancelled, then it is checked for an action that is being approved
        or whose outcome is unknown. In that order, so an approval that slips in first is seen (blocked), and one that comes
        after finds nothing left to claim.
        """
        c = oid(conversation_id)
        if not c:
            return {"cancelled": 0, "blocked": False}
        driver = ObjectId(driver_id)
        cancelled = await self._move_many({"driverId": driver, "conversationId": c}, "cancelled", ["proposed"], now or now_utc())
        blocked = await self._actions.find_one({"driverId": driver, "conversationId": c, "status": {"$in": list(BLOCKING_STATUSES)}}, {"_id": 1})
        return {"cancelled": cancelled, "blocked": blocked is not None}

    async def extend_retention(self, driver_id: str, conversation_id: str, retain_until: datetime) -> None:
        c = oid(conversation_id)
        if c:
            await self._actions.update_many(
                {"driverId": ObjectId(driver_id), "conversationId": c, "retainUntil": {"$lt": retain_until}}, {"$set": {"retainUntil": retain_until, "updatedAt": now_utc()}}
            )

    async def delete_for_conversation(self, driver_id: str, conversation_id: str) -> int:
        """Never one being approved or whose outcome is unknown: the record of a booking that may exist is kept."""
        c = oid(conversation_id)
        if not c:
            return 0
        result = await self._actions.delete_many({"driverId": ObjectId(driver_id), "conversationId": c, "status": {"$nin": list(BLOCKING_STATUSES)}})
        return result.deleted_count

    async def _move(self, filter_: dict[str, Any], to: str, from_: list[str], extra: dict[str, Any], now: datetime, request_id: str | None = None) -> dict[str, Any] | None:
        """One conditional move."""
        return await self._actions.find_one_and_update({**filter_, "status": {"$in": _legal_sources(from_, to)}}, _update(to, extra, now, request_id), return_document=ReturnDocument.AFTER)

    async def _move_many(self, filter_: dict[str, Any], to: str, from_: list[str], now: datetime) -> int:
        result = await self._actions.update_many({**filter_, "status": {"$in": _legal_sources(from_, to)}}, _update(to, {}, now))
        return result.modified_count
