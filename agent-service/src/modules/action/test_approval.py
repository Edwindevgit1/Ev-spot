"""
The booking safety rules, against a real MongoDB (MONGODB_TEST_URI, default the local test server on 27018): only the
driver's approval of exactly what was shown creates a booking, once, and an unknown outcome is never sent as a new one.
"""

import asyncio
import os

import pytest

from src.modules.action.repositories.pending_action_repository import PendingActionRepository
from src.modules.action.services.approval_service import ApprovalService
from src.modules.action.services.proposal_service import ProposalService
from src.modules.action.services.reconcile_service import ReconcileService
from src.modules.conversation.models.index import ensure_agent_indexes
from src.modules.conversation.repositories.conversation_repository import ConversationRepository
from src.shared.config.db import AgentDatabase
from src.shared.errors.app_error import AppError
from src.shared.utils.js import from_ms
from src.test.fakes import CAR_ID, DRIVER_ID, NOW_MS, OTHER_DRIVER_ID, SLOT_DATE, STARTS_AT, STATION_ID, FakeEvSpot, Log, driver_session
from src.test.test_database import assert_test_database

URI = os.environ.get("MONGODB_TEST_URI") or "mongodb://127.0.0.1:27018/evspot_agent_unit_test"
BODY = {"stationId": STATION_ID, "chargerIndex": 0, "startsAt": STARTS_AT, "slotDate": SLOT_DATE, "socCurrent": 20, "socTarget": 80, "selectedCarId": CAR_ID}


class World:
    def __init__(self, database: AgentDatabase):
        self.now = NOW_MS
        self.evspot = FakeEvSpot()
        self.actions = PendingActionRepository(database)
        self.conversations = ConversationRepository(database)
        clock = lambda: self.now  # noqa: E731
        reconciler = ReconcileService(self.actions, self.evspot, Log(), clock)
        self.approvals = ApprovalService(self.actions, self.conversations, self.evspot, reconciler, Log(), clock)
        self.proposals = ProposalService(self.actions, self.conversations, self.evspot, 300, 30, Log(), clock)

    async def propose(self) -> tuple[str, dict]:
        conversation = await self.conversations.create(DRIVER_ID, from_ms(self.now), from_ms(self.now + 86_400_000))
        cid = str(conversation["_id"])
        return cid, await self.proposals.propose(driver_session(), cid, dict(BODY))

    def approve(self, cid: str, action: dict, request_id: str = "r1", params_hash: str | None = None, user: str = DRIVER_ID):
        return self.approvals.approve(driver_session(user), cid, action["id"], params_hash or action["paramsHash"], request_id)


@pytest.fixture
async def world():
    assert_test_database(URI)
    database = AgentDatabase(URI)
    await database.connect()
    for name in await database.db.list_collection_names():
        await database.db[name].delete_many({})
    await ensure_agent_indexes(database)
    yield World(database)
    await database.disconnect()


async def test_a_proposal_books_nothing(world):
    _, action = await world.propose()
    assert action["status"] == "proposed" and world.evspot.create_calls == []


async def test_simultaneous_approvals_send_one_booking(world):
    cid, action = await world.propose()
    results = await asyncio.gather(*[world.approve(cid, action, f"r{i}") for i in range(5)])
    assert len(world.evspot.create_calls) == 1
    assert world.evspot.create_calls[0]["clientRequestId"] == action["id"]
    assert sum(r["action"]["status"] == "succeeded" for r in results) >= 1
    assert (await world.approve(cid, action))["replayed"] is True


async def test_another_hash_or_driver_cannot_approve(world):
    cid, action = await world.propose()
    for kwargs, code in (({"params_hash": "0" * 64}, "ACTION_CHANGED"), ({"user": OTHER_DRIVER_ID}, "NOT_FOUND")):
        with pytest.raises(AppError) as error:
            await world.approve(cid, action, **kwargs)
        assert error.value.code == code
    assert world.evspot.create_calls == []


async def test_an_expired_proposal_cannot_be_approved(world):
    cid, action = await world.propose()
    world.now += 301_000
    with pytest.raises(AppError):
        await world.approve(cid, action)
    assert world.evspot.create_calls == []


async def test_a_lost_answer_is_reconciled_never_booked_again(world):
    cid, action = await world.propose()
    world.evspot.lose_next = True
    assert (await world.approve(cid, action))["action"]["status"] == "outcome_unknown"
    await world.approvals.reconcile_conversation(driver_session(), cid)
    stored = await world.actions.find_owned(DRIVER_ID, action["id"])
    assert stored["status"] == "succeeded"
    assert len(world.evspot.create_calls) == 1 and len(world.evspot.bookings) == 1


async def test_too_little_money_is_refused_before_anything_is_sent(world):
    cid, action = await world.propose()
    world.evspot.balance = 100
    result = (await world.approve(cid, action))["action"]
    assert (result["status"], result["failure"]["code"]) == ("failed_before_create", "INSUFFICIENT_BALANCE")
    assert world.evspot.create_calls == []
