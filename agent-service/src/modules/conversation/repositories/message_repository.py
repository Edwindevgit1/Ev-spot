"""Messages, always for one verified driver and one of their conversations (checked by the caller first)."""

from datetime import datetime
from typing import Any

from bson import ObjectId
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from src.shared.utils.js import now_utc
from src.shared.utils.object_id import oid

from ..models.message import COLLECTION
from ..models.retention import not_expired


def _scope(driver_id: str, conversation_id: str) -> dict[str, Any]:
    return {"driverId": ObjectId(driver_id), "conversationId": ObjectId(conversation_id)}


class MessageRepository:
    def __init__(self, database: Any):
        self._database = database

    @property
    def _messages(self) -> Any:
        return self._database.db[COLLECTION]

    async def upsert_user_message(self, driver_id: str, conversation_id: str, data: dict[str, Any]) -> tuple[dict[str, Any], bool]:
        """
        The user message for this send, created once: (message, created). A repeated send with the same clientMessageId
        returns the existing message, including when two copies arrive at the same moment (unique index + retry).
        """
        filter_ = {**_scope(driver_id, conversation_id), "clientMessageId": data["clientMessageId"]}
        for attempt in range(2):
            # The id is made here, like the reply's, so ids from this process sort in the order the messages were written.
            new_id = ObjectId()
            on_insert = {
                "_id": new_id,
                "role": "user",
                "text": data["text"],
                "inputMode": data["inputMode"],
                "status": "processing",
                "requestId": data["requestId"],
                "expiresAt": data["expiresAt"],
                "createdAt": now_utc(),
            }
            try:
                message = await self._messages.find_one_and_update(filter_, {"$setOnInsert": on_insert}, upsert=True, return_document=ReturnDocument.AFTER)
                return message, message["_id"] == new_id
            except DuplicateKeyError:
                if attempt == 1:
                    raise
        raise RuntimeError("unreachable")

    async def find_by_client_message_id(self, driver_id: str, conversation_id: str, client_message_id: str, now: datetime | None = None) -> dict[str, Any] | None:
        return await self._messages.find_one({**_scope(driver_id, conversation_id), "clientMessageId": client_message_id, **not_expired(now)})

    async def find_reply_to(self, driver_id: str, conversation_id: str, user_message_id: ObjectId, now: datetime | None = None) -> dict[str, Any] | None:
        return await self._messages.find_one({**_scope(driver_id, conversation_id), "replyToMessageId": user_message_id, **not_expired(now)})

    async def insert_assistant(self, driver_id: str, conversation_id: str, data: dict[str, Any]) -> dict[str, Any]:
        """The reply to a user message. The unique index allows only one; a second insert fails."""
        doc = {**_scope(driver_id, conversation_id), "role": "assistant", **data, "createdAt": now_utc()}
        await self._messages.insert_one(doc)
        return doc

    async def set_user_status(self, driver_id: str, conversation_id: str, message_id: ObjectId, status: str) -> None:
        await self._messages.update_one({"_id": message_id, **_scope(driver_id, conversation_id), "role": "user"}, {"$set": {"status": status}})

    async def list_page(self, driver_id: str, conversation_id: str, limit: int, before: str | None = None, now: datetime | None = None) -> list[dict[str, Any]]:
        """One page of a conversation, oldest first; `before` pages backwards."""
        query: dict[str, Any] = {**_scope(driver_id, conversation_id), **not_expired(now)}
        if before and oid(before):
            query["_id"] = {"$lt": oid(before)}
        rows = await self._messages.find(query).sort([("createdAt", -1), ("_id", -1)]).limit(limit).to_list()
        return rows[::-1]

    async def recent_exchanges(self, driver_id: str, conversation_id: str, limit: int, now: datetime | None = None) -> list[dict[str, Any]]:
        """The last answered exchanges, oldest first, for the model's context. Failed or unanswered sends are left out."""
        query = {**_scope(driver_id, conversation_id), **not_expired(now), "$or": [{"role": "assistant"}, {"role": "user", "status": "answered"}]}
        rows = await self._messages.find(query, {"role": 1, "text": 1}).sort([("createdAt", -1), ("_id", -1)]).limit(limit).to_list()
        return rows[::-1]

    async def extend_retention(self, driver_id: str, conversation_id: str, expires_at: datetime) -> None:
        await self._messages.update_many(_scope(driver_id, conversation_id), {"$set": {"expiresAt": expires_at}})

    async def delete_for_conversation(self, driver_id: str, conversation_id: str) -> None:
        await self._messages.delete_many(_scope(driver_id, conversation_id))
