"""Tool records, always for one verified driver and one of their conversations."""

import json
from datetime import datetime
from typing import Any

from bson import ObjectId

from src.shared.utils.js import now_utc

from ..models.retention import not_expired
from ..models.tool_execution import COLLECTION, MAX_RAW_ARGS_CHARS


def _cap_raw(raw: Any) -> Any:
    """The model's raw arguments are untrusted: kept only as far as MAX_RAW_ARGS_CHARS of JSON."""
    try:
        text = json.dumps(raw, separators=(",", ":"), ensure_ascii=False, allow_nan=False)
    except (TypeError, ValueError):
        return "[unserialisable]"
    return raw if len(text) <= MAX_RAW_ARGS_CHARS else f"{text[:MAX_RAW_ARGS_CHARS]}…"


def _scope(driver_id: str, conversation_id: str) -> dict[str, Any]:
    return {"driverId": ObjectId(driver_id), "conversationId": ObjectId(conversation_id)}


class ToolExecutionRepository:
    def __init__(self, database: Any):
        self._database = database

    @property
    def _records(self) -> Any:
        return self._database.db[COLLECTION]

    async def insert_many(self, driver_id: str, conversation_id: str, user_message_id: ObjectId, records: list[dict[str, Any]], expires_at: datetime) -> None:
        if not records:
            return
        stamp = now_utc()
        docs = []
        for r in records:
            doc = {**r, **_scope(driver_id, conversation_id), "userMessageId": user_message_id, "expiresAt": expires_at, "createdAt": stamp}
            if "argsRaw" in r:
                doc["argsRaw"] = _cap_raw(r["argsRaw"])
            if r.get("resultDigest") is not None:
                doc["resultDigest"] = r["resultDigest"][:2000]
            docs.append(doc)
        await self._records.insert_many(docs)

    async def list_for_conversation(self, driver_id: str, conversation_id: str, now: datetime | None = None) -> list[dict[str, Any]]:
        return await self._records.find({**_scope(driver_id, conversation_id), **not_expired(now)}).sort("_id", 1).to_list()

    async def extend_retention(self, driver_id: str, conversation_id: str, expires_at: datetime) -> None:
        await self._records.update_many(_scope(driver_id, conversation_id), {"$set": {"expiresAt": expires_at}})

    async def delete_for_conversation(self, driver_id: str, conversation_id: str) -> None:
        await self._records.delete_many(_scope(driver_id, conversation_id))
