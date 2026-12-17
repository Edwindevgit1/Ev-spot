"""
Conversations, always for one verified driver. Every method takes the driver id first and puts it in the query, so a driver
can never read, lock, change or delete another driver's conversation: those simply look absent.
"""

from datetime import datetime
from typing import Any

from bson import ObjectId
from pymongo import ReturnDocument

from src.shared.utils.js import now_utc
from src.shared.utils.object_id import oid

from ..models.conversation import COLLECTION
from ..models.retention import not_expired


def _unlocked(now: datetime) -> dict[str, Any]:
    return {"$or": [{"turnLock": {"$exists": False}}, {"turnLock": None}, {"turnLock.until": {"$lte": now}}]}


class ConversationRepository:
    def __init__(self, database: Any):
        self._database = database

    @property
    def _conversations(self) -> Any:
        return self._database.db[COLLECTION]

    async def create(self, driver_id: str, now: datetime, expires_at: datetime) -> dict[str, Any]:
        stamp = now_utc()
        doc = {
            "driverId": ObjectId(driver_id),
            "status": "active",
            "title": "New conversation",
            "state": {"lastResults": []},
            "messageCount": 0,
            "lastMessageAt": now,
            "expiresAt": expires_at,
            "createdAt": stamp,
            "updatedAt": stamp,
        }
        await self._conversations.insert_one(doc)
        return doc

    async def find_owned(self, driver_id: str, conversation_id: str, now: datetime | None = None) -> dict[str, Any] | None:
        _id = oid(conversation_id)
        return await self._conversations.find_one({"_id": _id, "driverId": ObjectId(driver_id), **not_expired(now)}) if _id else None

    async def list_owned(self, driver_id: str, limit: int, now: datetime | None = None) -> list[dict[str, Any]]:
        cursor = self._conversations.find({"driverId": ObjectId(driver_id), **not_expired(now)}, {"turnLock": 0}).sort("lastMessageAt", -1).limit(limit)
        return await cursor.to_list()

    async def count_active(self, driver_id: str, now: datetime | None = None) -> int:
        return await self._conversations.count_documents({"driverId": ObjectId(driver_id), "status": "active", **not_expired(now)})

    async def acquire_turn_lock(self, driver_id: str, conversation_id: str, request_id: str, until: datetime, now: datetime | None = None) -> dict[str, Any] | None:
        """
        Takes the turn lock, atomically: only when the conversation is the driver's, active, not expired, and nobody holds a
        live lock. Of any number of requests arriving together, exactly one gets it. None when it could not be taken.
        """
        _id = oid(conversation_id)
        if not _id:
            return None
        now = now or now_utc()
        return await self._conversations.find_one_and_update(
            {"_id": _id, "driverId": ObjectId(driver_id), "status": "active", **not_expired(now), **_unlocked(now)},
            {"$set": {"turnLock": {"requestId": request_id, "until": until}, "updatedAt": now_utc()}},
            return_document=ReturnDocument.AFTER,
        )

    async def release_turn_lock(self, driver_id: str, conversation_id: str, request_id: str) -> None:
        """Releases the lock only if this request still holds it."""
        _id = oid(conversation_id)
        if _id:
            await self._conversations.update_one({"_id": _id, "driverId": ObjectId(driver_id), "turnLock.requestId": request_id}, {"$unset": {"turnLock": 1}, "$set": {"updatedAt": now_utc()}})

    async def complete_turn(self, driver_id: str, conversation_id: str, request_id: str, change: dict[str, Any]) -> dict[str, Any] | None:
        """
        Records a finished turn and releases the lock in one step, only if this request still holds the lock. None when it no
        longer does (its turn ran past the lock), so a late turn can never overwrite a newer one.
        """
        _id = oid(conversation_id)
        if not _id:
            return None
        set_ = {"state": change["state"], "lastMessageAt": change["lastMessageAt"], "expiresAt": change["expiresAt"], "updatedAt": now_utc()}
        if change.get("title"):
            set_["title"] = change["title"]
        updated = await self._conversations.find_one_and_update(
            {"_id": _id, "driverId": ObjectId(driver_id), "turnLock.requestId": request_id},
            {"$set": set_, "$inc": {"messageCount": change["addedMessages"]}, "$unset": {"turnLock": 1}},
            return_document=ReturnDocument.AFTER,
        )
        if updated and updated["messageCount"] >= change["closeAtMessages"] and updated["status"] == "active":
            await self._conversations.update_one({"_id": _id, "driverId": ObjectId(driver_id)}, {"$set": {"status": "closed", "updatedAt": now_utc()}})
            updated["status"] = "closed"
        return updated

    async def set_selected_station(self, driver_id: str, conversation_id: str, station: dict[str, str], now: datetime | None = None) -> dict[str, Any] | None:
        """Sets the map-selected station. Refused (None) while a turn holds the lock."""
        _id = oid(conversation_id)
        if not _id:
            return None
        now = now or now_utc()
        selected = {"stationId": ObjectId(station["stationId"]), "name": station["name"][:80], "selectedAt": now}
        return await self._conversations.find_one_and_update(
            {"_id": _id, "driverId": ObjectId(driver_id), **not_expired(now), **_unlocked(now)},
            {"$set": {"state.selectedStation": selected, "updatedAt": now_utc()}},
            return_document=ReturnDocument.AFTER,
        )

    async def clear_selected_station(self, driver_id: str, conversation_id: str, request_id: str) -> bool:
        """Only the request holding the turn lock may, so it cannot undo a newer turn's choice."""
        _id = oid(conversation_id)
        if not _id:
            return False
        result = await self._conversations.update_one(
            {"_id": _id, "driverId": ObjectId(driver_id), "turnLock.requestId": request_id}, {"$unset": {"state.selectedStation": 1}, "$set": {"updatedAt": now_utc()}}
        )
        return result.matched_count == 1

    async def delete_owned(self, driver_id: str, conversation_id: str) -> bool:
        _id = oid(conversation_id)
        if not _id:
            return False
        return (await self._conversations.delete_one({"_id": _id, "driverId": ObjectId(driver_id)})).deleted_count == 1
