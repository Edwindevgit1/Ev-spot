"""
Conversation persistence against a throwaway MongoDB: driver isolation on every method, expired documents treated as gone
before TTL removes them, indexes, the turn lock and duplicate sends under concurrency, and retention of all three.
"""

import asyncio
from datetime import UTC, datetime, timedelta

import pytest
from bson import ObjectId
from pymongo.errors import DuplicateKeyError

from src.modules.conversation.models.retention import MAX_MESSAGES_PER_CONVERSATION, expiry_from
from src.modules.conversation.repositories.conversation_repository import ConversationRepository
from src.modules.conversation.repositories.message_repository import MessageRepository
from src.modules.conversation.repositories.tool_execution_repository import ToolExecutionRepository
from src.test.action_fixtures import database  # noqa: F401

DATABASE = "evspot_agent_persistence_test"
A, B = str(ObjectId()), str(ObjectId())
RECORD = {"iteration": 1, "tool": "get_selected_vehicle", "args": {}, "argsRaw": {}, "normalizations": [], "ok": True, "durationMs": 12, "resultDigest": "Nexon, CCS2"}


def later(days=30):
    return expiry_from(datetime.now(UTC).replace(microsecond=0), days)


def soon():
    return datetime.now(UTC) + timedelta(minutes=1)


def user_msg(client_id, text="nearest charger?", expires_at=None):
    return {"clientMessageId": client_id, "text": text, "inputMode": "text", "requestId": "req-1", "expiresAt": expires_at or later()}


class Repos:
    def __init__(self, database):
        self.db = database.db
        self.conversations = ConversationRepository(database)
        self.messages = MessageRepository(database)
        self.tools = ToolExecutionRepository(database)

    async def create(self, expires_at=None):
        return str((await self.conversations.create(A, datetime.now(UTC), expires_at or later()))["_id"])

    async def with_message(self, expires_at=None):
        c = await self.create(expires_at)
        message, _ = await self.messages.upsert_user_message(A, c, user_msg("m-1", expires_at=expires_at))
        await self.tools.insert_many(A, c, message["_id"], [RECORD], expires_at or later())
        return c, message

    async def conversation(self, c):
        return await self.db["agent_conversations"].find_one({"_id": ObjectId(c)})

    async def complete(self, c, request_id, expires_at=None):
        change = {"state": {"lastResults": []}, "addedMessages": 2, "lastMessageAt": datetime.now(UTC), "expiresAt": expires_at or later(), "closeAtMessages": MAX_MESSAGES_PER_CONVERSATION}
        return await self.conversations.complete_turn(A, c, request_id, change)


@pytest.fixture
def repos(database):  # noqa: F811
    return Repos(database)


async def test_indexes(repos):
    for name in ("agent_conversations", "agent_messages", "agent_tool_executions"):
        indexes = (await repos.db[name].index_information()).values()
        assert next(i for i in indexes if i["key"] == [("expiresAt", 1)])["expireAfterSeconds"] == 0
    messages = (await repos.db["agent_messages"].index_information()).values()
    by = {tuple(k for k, _ in i["key"]): i for i in messages}
    for field, kind in (("clientMessageId", "string"), ("replyToMessageId", "objectId")):
        index = by[("conversationId", field)]
        assert index["unique"] and index["partialFilterExpression"] == {field: {"$type": kind}}
    conversations = (await repos.db["agent_conversations"].index_information()).values()
    assert any(i["key"] == [("driverId", 1), ("lastMessageAt", -1)] for i in conversations)


async def test_another_drivers_conversation_looks_absent(repos):
    conv, msgs, tools = repos.conversations, repos.messages, repos.tools
    c, message = await repos.with_message()
    assert await conv.find_owned(B, c) is None and await conv.list_owned(B, 10) == [] and await conv.count_active(B) == 0
    assert await conv.acquire_turn_lock(B, c, "b-req", soon()) is None
    assert await conv.set_selected_station(B, c, {"stationId": str(ObjectId()), "name": "x"}) is None
    assert await msgs.find_by_client_message_id(B, c, "m-1") is None
    assert await msgs.list_page(B, c, 50) == [] and await msgs.recent_exchanges(B, c, 10) == [] and await tools.list_for_conversation(B, c) == []
    assert await conv.delete_owned(B, c) is False
    await msgs.delete_for_conversation(B, c)
    await tools.delete_for_conversation(B, c)
    await msgs.extend_retention(B, c, datetime(1970, 1, 1, tzinfo=UTC))

    assert await conv.find_owned(A, c) is not None
    assert len(await msgs.list_page(A, c, 50)) == 1 and len(await tools.list_for_conversation(A, c)) == 1
    assert (await repos.db["agent_messages"].find_one({"_id": message["_id"]}))["expiresAt"] > datetime.now(UTC)


@pytest.mark.parametrize("bad", ["", "abc", "{ $ne: null }", "123456789012"])
async def test_refuses_ids_that_are_not_object_ids(repos, bad):
    assert await repos.conversations.find_owned(A, bad) is None
    assert await repos.conversations.acquire_turn_lock(A, bad, "r", datetime.now(UTC)) is None


async def test_expired_documents_count_as_gone(repos):
    conv, msgs, tools = repos.conversations, repos.messages, repos.tools
    c, _ = await repos.with_message()
    past = datetime.now(UTC) - timedelta(seconds=1)
    await repos.db["agent_conversations"].update_one({"_id": ObjectId(c)}, {"$set": {"expiresAt": past}})
    await msgs.extend_retention(A, c, past)
    await tools.extend_retention(A, c, past)
    assert await repos.conversation(c) is not None  # still in the collection
    assert await conv.find_owned(A, c) is None and await conv.list_owned(A, 10) == [] and await conv.count_active(A) == 0
    assert await conv.acquire_turn_lock(A, c, "r", soon()) is None
    assert await msgs.list_page(A, c, 50) == [] and await msgs.find_by_client_message_id(A, c, "m-1") is None
    assert await tools.list_for_conversation(A, c) == []


async def test_retention_moves_all_three_together(repos):
    c, message = await repos.with_message(later(1))
    assert await repos.conversations.acquire_turn_lock(A, c, "req-x", soon())
    new = later(30)
    await repos.complete(c, "req-x", new)
    await repos.messages.extend_retention(A, c, new)
    await repos.tools.extend_retention(A, c, new)
    times = [
        (await repos.conversation(c))["expiresAt"],
        (await repos.db["agent_messages"].find_one({"_id": message["_id"]}))["expiresAt"],
        (await repos.db["agent_tool_executions"].find_one({"conversationId": ObjectId(c)}))["expiresAt"],
    ]
    assert times == [new] * 3 and new - datetime.now(UTC) > timedelta(days=29)


async def test_one_of_ten_gets_the_turn_lock(repos):
    c = await repos.create()
    results = await asyncio.gather(*[repos.conversations.acquire_turn_lock(A, c, f"req-{i}", soon()) for i in range(10)])
    assert len([r for r in results if r]) == 1


async def test_a_crashed_requests_lock_expires_and_only_its_holder_releases(repos):
    conv, c = repos.conversations, await repos.create()
    assert await conv.acquire_turn_lock(A, c, "dead", datetime.now(UTC) - timedelta(milliseconds=1))
    assert await conv.acquire_turn_lock(A, c, "next", soon())
    await conv.release_turn_lock(A, c, "dead")
    assert await conv.acquire_turn_lock(A, c, "third", soon()) is None
    await conv.release_turn_lock(A, c, "next")
    assert await conv.acquire_turn_lock(A, c, "third", soon())


async def test_a_turn_that_lost_its_lock_records_nothing(repos):
    conv, c = repos.conversations, await repos.create()
    await conv.acquire_turn_lock(A, c, "slow", datetime.now(UTC) - timedelta(milliseconds=1))
    await conv.acquire_turn_lock(A, c, "fresh", soon())
    assert await repos.complete(c, "slow") is None
    assert (await repos.conversation(c))["turnLock"]["requestId"] == "fresh"


async def test_the_map_selection_waits_for_a_turn(repos):
    conv, c = repos.conversations, await repos.create()
    station = {"stationId": str(ObjectId()), "name": "Hub"}
    await conv.acquire_turn_lock(A, c, "turn", soon())
    assert await conv.set_selected_station(A, c, station) is None
    await conv.release_turn_lock(A, c, "turn")
    assert (await conv.set_selected_station(A, c, station))["state"]["selectedStation"]["name"] == "Hub"


async def test_closes_at_the_message_limit(repos):
    conv, c = repos.conversations, await repos.create()
    await repos.db["agent_conversations"].update_one({"_id": ObjectId(c)}, {"$set": {"messageCount": MAX_MESSAGES_PER_CONVERSATION - 2}})
    await conv.acquire_turn_lock(A, c, "r", soon())
    assert (await repos.complete(c, "r"))["status"] == "closed"
    assert await conv.acquire_turn_lock(A, c, "next", soon()) is None


async def test_ten_copies_of_one_send_make_one_message(repos):
    c = await repos.create()
    results = await asyncio.gather(*[repos.messages.upsert_user_message(A, c, user_msg("same-id")) for _ in range(10)])
    assert len({m["_id"] for m, _ in results}) == 1 and [created for _, created in results].count(True) == 1
    assert await repos.db["agent_messages"].count_documents({"conversationId": ObjectId(c)}) == 1


async def test_a_message_has_only_one_answer(repos):
    c = await repos.create()
    message, _ = await repos.messages.upsert_user_message(A, c, user_msg("m-1"))
    answer = {"replyToMessageId": message["_id"], "text": "Here you go.", "cards": [], "meta": {}, "requestId": "r", "expiresAt": later()}
    results = await asyncio.gather(repos.messages.insert_assistant(A, c, answer), repos.messages.insert_assistant(A, c, answer), return_exceptions=True)
    assert [isinstance(r, DuplicateKeyError) for r in results].count(True) == 1
    assert (await repos.messages.find_reply_to(A, c, message["_id"]))["text"] == "Here you go."


async def test_the_same_client_id_elsewhere_is_another_message(repos):
    one, _ = await repos.messages.upsert_user_message(A, await repos.create(), user_msg("same-id"))
    two, _ = await repos.messages.upsert_user_message(A, await repos.create(), user_msg("same-id"))
    assert one["_id"] != two["_id"]


async def test_history_is_answered_exchanges_only_and_raw_arguments_are_capped(repos):
    msgs, c = repos.messages, await repos.create()
    q1, _ = await msgs.upsert_user_message(A, c, user_msg("1", "first"))
    await msgs.insert_assistant(A, c, {"replyToMessageId": q1["_id"], "text": "answer one", "cards": [], "meta": {}, "requestId": "r", "expiresAt": later()})
    await msgs.set_user_status(A, c, q1["_id"], "answered")
    q2, _ = await msgs.upsert_user_message(A, c, user_msg("2", "failed one"))
    await msgs.set_user_status(A, c, q2["_id"], "failed")
    assert [(m["role"], m["text"]) for m in await msgs.recent_exchanges(A, c, 10)] == [("user", "first"), ("assistant", "answer one")]
    await repos.tools.insert_many(A, c, q1["_id"], [{**RECORD, "argsRaw": {"junk": "x" * 5000}}], later())
    [stored] = await repos.tools.list_for_conversation(A, c)
    assert isinstance(stored["argsRaw"], str) and len(stored["argsRaw"]) <= 2001
