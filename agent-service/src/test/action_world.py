"""
The whole service over HTTP for the action tests: the real app, services and a throwaway MongoDB, with EV Spot's booking
side as an in-memory fake that behaves like the real server's idempotent POST /bookings, and the reads as recording mocks.
"""

import asyncio
import os
import time
from datetime import UTC, datetime, timedelta
from typing import Any

from bson import ObjectId

from src.app import AppDependencies, create_app
from src.modules.action.repositories.pending_action_repository import PendingActionRepository
from src.modules.action.services.approval_service import ApprovalService
from src.modules.action.services.auto_booking_service import AutoBookingService
from src.modules.action.services.proposal_service import ProposalService
from src.modules.action.services.reconcile_service import ReconcileService
from src.modules.action.services.walk_in_approval_service import WalkInApprovalService
from src.modules.action.services.walk_in_proposal_service import WalkInProposalService
from src.modules.agent.orchestration.orchestrator import Orchestrator, OrchestratorLimits
from src.modules.agent.tools.index import create_driver_tools
from src.modules.auth.services.driver_auth_service import DriverAuthService
from src.modules.conversation.models.index import ensure_agent_indexes
from src.modules.conversation.repositories.conversation_repository import ConversationRepository
from src.modules.conversation.repositories.message_repository import MessageRepository
from src.modules.conversation.repositories.tool_execution_repository import ToolExecutionRepository
from src.modules.conversation.services.conversation_service import ConversationService
from src.modules.evspot.errors import EvSpotApiError, EvSpotUnavailableError
from src.modules.evspot.evspot_client import EvSpotClient
from src.shared.config.db import AgentDatabase
from src.shared.utils.js import iso
from src.test.app_client import Ready, client_of
from src.test.fakes import CAR_ID, S1, Api, AsyncMock, Log, ScriptedLlm, says
from src.test.stub_server import DRIVER_ID, OTHER_DRIVER_ID, OWNER_ID, TOKEN, StubReply, StubServer, me_reply
from src.test.test_database import assert_test_database

BODY = {"stationId": S1, "chargerIndex": 0, "startsAt": "2026-12-11T09:30:00.000Z", "slotDate": "2026-12-11", "socCurrent": 20, "socTarget": 80, "selectedCarId": CAR_ID}


def database_uri(name: str) -> str:
    base = os.environ.get("MONGODB_TEST_URI") or "mongodb://127.0.0.1:27018/x_test"
    return base.rsplit("/", 1)[0] + f"/{name}"


async def clean_database(name: str) -> AgentDatabase:
    """A throwaway local database, emptied, with the service's indexes."""
    uri = database_uri(name)
    assert_test_database(uri)
    database = AgentDatabase(uri)
    await database.connect()
    for collection in await database.db.list_collection_names():
        await database.db[collection].delete_many({})
    await ensure_agent_indexes(database)
    return database


def quote(**over: Any) -> dict[str, Any]:
    return {
        "batteryKwh": 40,
        "socCurrent": 20,
        "socTarget": 80,
        "energyKwh": 24,
        "tariffPaisePerKwh": 1800,
        "estimatedCostPaise": 43200,
        "bookingFeePaise": 3000,
        "amountPaise": 3000,
        "chargerIndex": 0,
        "chargerId": "EVS-d1-C1",
        **over,
    }


class BookingSide:
    """
    EV Spot's booking side, faithful to the server: one booking per clientRequestId (replayed after), a closed key refuses
    every request, a request still running answers REQUEST_IN_PROGRESS, and closing a key follows the server's proof rules.
    `next` queues how the coming POSTs behave: "ok", "timeout_after_commit", "timeout_before_commit", "reached_then_hung",
    "stalled", "unauthorized", "in_progress", "server_error", or (status, code, message) for a refusal.
    """

    def __init__(self) -> None:
        self.store: list[dict[str, Any]] = []
        self.keys: dict[str, dict[str, Any]] = {}  # {"state": processing | stalled | done | failed | closed, "claims"}
        self.next: list[Any] = []
        self.gate: tuple[asyncio.Event, asyncio.Event] | None = None  # (entered, release): holds the next POST
        self.create_booking = AsyncMock(side_effect=self._create)
        self.list_bookings = AsyncMock(side_effect=lambda *_: self.store[::-1])
        self.close_booking_request = AsyncMock(side_effect=self._close)

    def _commit(self, req: dict[str, Any]) -> dict[str, Any]:
        key = req["clientRequestId"]
        existing = next((b for b in self.store if b["clientRequestId"] == key), None)
        if existing:
            return {"booking": existing, "replayed": True}
        booking = {
            "id": str(ObjectId()),
            "reference": f"BKG-{len(self.store) + 1:08d}",
            "clientRequestId": key,
            "stationId": req["stationId"],
            "stationName": "Marine Drive Hub",
            "chargerId": "EVS-d1-C1",
            "startsAt": req["startsAt"],
            "endsAt": iso(datetime.fromisoformat(req["startsAt"].replace("Z", "+00:00")) + timedelta(hours=1)),
            "bookedAt": iso(datetime.now(UTC)),
            "bookingFeePaise": 3000,
            "amountPaise": 3000,
            "refundedPaise": 0,
            "paymentStatus": "paid",
            "status": "pending",
        }
        self.store.append(booking)
        self.keys[key] = {"state": "done", "claims": self.keys.get(key, {}).get("claims", 0) + 1}
        return {"booking": booking, "replayed": False}

    def finish_running(self, req: dict[str, Any]) -> None:
        """A request that reached EV Spot earlier and was left running now finishes and saves its booking."""
        del self.keys[req["clientRequestId"]]
        self._commit(req)

    async def _create(self, _creds: Any, req: dict[str, Any], *_: Any) -> dict[str, Any]:
        if self.gate:
            (entered, release), self.gate = self.gate, None
            entered.set()
            await release.wait()
        key = req["clientRequestId"]
        k = self.keys.get(key)
        state = k["state"] if k else None
        if state == "closed":
            raise EvSpotApiError(409, "REQUEST_CLOSED", "That booking request was withdrawn and nothing was booked.")
        if state == "processing":
            raise EvSpotApiError(409, "REQUEST_IN_PROGRESS", "Still working on it.")
        if state == "done":
            return self._commit(req)
        behaviour = self.next.pop(0) if self.next else "ok"
        claims = (k["claims"] if k else 0) + 1
        if behaviour == "ok":
            return self._commit(req)
        if behaviour == "timeout_after_commit":
            self._commit(req)
            raise EvSpotUnavailableError("timeout")
        if behaviour == "timeout_before_commit":
            raise EvSpotUnavailableError("timeout")
        if behaviour in ("reached_then_hung", "stalled"):
            self.keys[key] = {"state": "processing" if behaviour == "reached_then_hung" else "stalled", "claims": claims}
            raise EvSpotUnavailableError("timeout")
        if behaviour == "server_error":
            raise EvSpotUnavailableError("server_error", 500)
        if behaviour == "unauthorized":
            raise EvSpotApiError(401, "UNAUTHENTICATED", "Please sign in.")
        if behaviour == "in_progress":
            raise EvSpotApiError(409, "REQUEST_IN_PROGRESS", "Still working on it.")
        self.keys[key] = {"state": "failed", "claims": claims}
        raise EvSpotApiError(*behaviour)

    async def _close(self, _creds: Any, key: str, *_: Any) -> dict[str, Any]:
        k = self.keys.get(key)
        if not k:
            self.keys[key] = {"state": "closed", "claims": 0}
            return {"outcome": "closed"}
        if k["state"] == "closed":
            return {"outcome": "closed"}
        if k["state"] == "done":
            return {"outcome": "created", "booking": next(b for b in self.store if b["clientRequestId"] == key)}
        if k["state"] == "processing":
            return {"outcome": "in_progress"}
        if k["state"] == "failed" and k["claims"] == 1:
            k["state"] = "closed"
            return {"outcome": "closed"}
        return {"outcome": "unprovable"}


class WalkInSide:
    """
    EV Spot's walk-in side: the same key returns the same walk-in (replayed). `mode` picks how the POST goes wrong:
    "ok", "timeout_after_create", "timeout_before_create", "server_error", "malformed_after_create", "refused",
    "unauthenticated" or "slow".
    """

    def __init__(self, timeout: bool = False) -> None:
        self.created: dict[str, dict[str, Any]] = {}
        self.mode = "timeout_before_create" if timeout else "ok"
        self.hide_from_list = False
        self.active = False  # the driver already has another walk-in in progress
        self.list_walk_ins = AsyncMock(side_effect=self._list)
        self.create_walk_in = AsyncMock(side_effect=self._create)

    def walk_in(self, key: str, station_id: str, **over: Any) -> dict[str, Any]:
        return {
            "id": f"{0xA001 + len(self.created):024x}",
            "clientRequestId": key,
            "active": True,
            "status": "requested",
            "stationId": station_id,
            "stationName": "Fort Kochi Fast",
            "carLabel": "Nexon",
            "tariffPaisePerKwh": 1800,
            "requestedAt": "2026-12-11T06:00:00.000Z",
            **over,
        }

    def _list(self, *_: Any) -> list[dict[str, Any]]:
        own = [] if self.hide_from_list else list(self.created.values())
        return own + ([self.walk_in("other-" + "x" * 16, S1, id="f" * 24)] if self.active else [])

    async def _create(self, _creds: Any, req: dict[str, str], *_: Any) -> dict[str, Any]:
        if self.mode == "unauthenticated":
            raise EvSpotApiError(401, "UNAUTHENTICATED", "Please sign in.")
        if self.mode == "refused":
            raise EvSpotApiError(400, "VALIDATION", "That station is not taking walk-ins.")
        if self.mode == "server_error":
            raise EvSpotUnavailableError("server_error", 503)
        if self.mode == "timeout_before_create":
            raise EvSpotUnavailableError("timeout")
        if self.mode == "slow":
            await asyncio.sleep(0.06)
        key = req["clientRequestId"]
        replayed = key in self.created
        walk_in = self.created.get(key) or self.walk_in(key, req["stationId"])
        self.created[key] = walk_in
        if self.mode == "timeout_after_create":
            raise EvSpotUnavailableError("timeout")
        if self.mode == "malformed_after_create":
            raise EvSpotUnavailableError("bad_response", 200)
        return {"walkIn": walk_in, "replayed": replayed}


def evspot_stub() -> StubServer:
    """Answers GET /auth/me for the test drivers and an owner."""

    def handle(r: Any) -> StubReply:
        cookie = r.headers.get("cookie", "")
        for user, role in ((DRIVER_ID, "user"), (OTHER_DRIVER_ID, "user"), (OWNER_ID, "owner")):
            if f"ev_{user}_access=" in cookie:
                return me_reply(user, role)
        return StubReply(401, {"success": False, "message": "Please sign in.", "code": "UNAUTHENTICATED"})

    return StubServer(handle)


def as_driver(user: str = DRIVER_ID) -> dict[str, str]:
    return {"x-session-role": user, "cookie": f"ev_{user}_access={TOKEN}"}


def now_ms() -> float:
    return time.time() * 1000


class World:
    """One built service: the client, the fakes, and direct access to what was stored."""

    def __init__(
        self,
        database: AgentDatabase,
        evspot_url: str,
        rate_limits: bool = False,
        llm: ScriptedLlm | None = None,
        reads: Api | None = None,
        walk_ins: bool | WalkInSide = False,
        walk_in_timeout: bool = False,
        turns_per_minute: int = 10,
        auto_booking: bool = True,
    ):
        self.database = database
        self.reads = reads or Api()
        self.bookings = BookingSide()
        self.quote = AsyncMock(return_value=quote())
        self.wallet = AsyncMock(return_value={"balancePaise": 12000})
        self.llm = llm or ScriptedLlm(says("Hello!"))
        self.actions = PendingActionRepository(database)
        self.conversations_repo = ConversationRepository(database)

        api = type("BookingApi", (), {})()
        for name in ("list_cars", "map_stations", "nearby_stations", "charger_availability", "booking_slots", "driving_route"):
            setattr(api, name, getattr(self.reads, name))
        api.booking_quote, api.wallet_balance = self.quote, self.wallet
        api.list_bookings, api.create_booking = self.bookings.list_bookings, self.bookings.create_booking
        # An existing WalkInSide is shared, as EV Spot is by a restarted service.
        self.walk_ins = walk_ins if isinstance(walk_ins, WalkInSide) else WalkInSide(walk_in_timeout)
        api.list_walk_ins, api.create_walk_in = self.walk_ins.list_walk_ins, self.walk_ins.create_walk_in
        self.api = api

        # Reconciliation gets only its two calls, as in production.
        reconcile_api = type("ReconcileApi", (), {})()
        reconcile_api.list_bookings, reconcile_api.close_booking_request = self.bookings.list_bookings, self.bookings.close_booking_request
        self.reconciler = ReconcileService(self.actions, reconcile_api, Log(), now_ms)
        self.approvals = ApprovalService(self.actions, self.conversations_repo, api, self.reconciler, Log(), now_ms)
        orchestrator = Orchestrator(self.llm, create_driver_tools(self.reads, Log()), OrchestratorLimits(3, 4, 30_000), Log(), now_ms)
        self.walk_in_approvals = WalkInApprovalService(self.actions, self.conversations_repo, api, Log(), now_ms) if walk_ins else None

        async def reconcile_conversation(*args: Any) -> None:
            await self.approvals.reconcile_conversation(*args)
            if self.walk_in_approvals:
                await self.walk_in_approvals.reconcile_conversation(*args)

        auto = AutoBookingService(self.actions, self.conversations_repo, api, self.approvals, create_driver_tools(self.reads, Log()), 300, 30, Log(), now_ms)
        conversations = ConversationService(
            self.conversations_repo,
            MessageRepository(database),
            ToolExecutionRepository(database),
            self.actions,
            orchestrator,
            self.reads,
            30,
            8,
            60_000,
            Log(),
            now_ms,
            type("Reconciliation", (), {"reconcile_conversation": staticmethod(reconcile_conversation)})(),
            auto_booking=auto if auto_booking else None,
        )
        proposals = ProposalService(self.actions, self.conversations_repo, api, 300, 30, Log(), now_ms)
        walk_in_proposals = WalkInProposalService(self.actions, self.conversations_repo, api, 300, 30, Log(), now_ms) if walk_ins else None
        app = create_app(
            AppDependencies(
                driver_auth=DriverAuthService(EvSpotClient(evspot_url, 2000), Log()),
                readiness=Ready(),
                conversations=conversations,
                turns_per_minute=turns_per_minute,
                trust_proxy=0,
                rate_limits=rate_limits,
                proposals=proposals,
                approvals=self.approvals,
                walk_in_proposals=walk_in_proposals,
                walk_in_approvals=self.walk_in_approvals,
            )
        )
        self.client = client_of(app)

    def evspot_calls(self) -> int:
        return sum(m.await_count for m in self.evspot_mocks())

    def evspot_mocks(self) -> list[AsyncMock]:
        booking = [self.quote, self.wallet, self.bookings.create_booking, self.bookings.list_bookings, self.bookings.close_booking_request]
        return [*self.reads.mocks(), *booking, self.walk_ins.list_walk_ins, self.walk_ins.create_walk_in]

    # ---------- what the web app does ----------

    async def new_conversation(self, user: str = DRIVER_ID) -> str:
        res = await self.client.post("/conversations", headers=as_driver(user), json={})
        return res.json()["data"]["conversation"]["id"]

    async def propose_again(self, conversation_id: str, user: str = DRIVER_ID, **over: Any) -> Any:
        return await self.client.post(f"/conversations/{conversation_id}/booking-proposals", headers=as_driver(user), json={**BODY, **over})

    async def proposed(self, user: str = DRIVER_ID) -> tuple[str, dict[str, Any]]:
        conversation_id = await self.new_conversation(user)
        res = await self.propose_again(conversation_id, user)
        assert res.status_code == 201, res.text
        return conversation_id, res.json()["data"]["action"]

    async def approve(self, conversation_id: str, action_id: str, params_hash: str, user: str = DRIVER_ID) -> Any:
        return await self.client.post(f"/conversations/{conversation_id}/actions/{action_id}/approve", headers=as_driver(user), json={"paramsHash": params_hash})

    async def approved(self, conversation_id: str, action: dict[str, Any]) -> dict[str, Any]:
        res = await self.approve(conversation_id, action["id"], action["paramsHash"])
        assert res.status_code == 200, res.text
        return res.json()["data"]["action"]

    async def reject(self, conversation_id: str, action_id: str, user: str = DRIVER_ID) -> Any:
        return await self.client.post(f"/conversations/{conversation_id}/actions/{action_id}/reject", headers=as_driver(user), json={})

    async def get(self, conversation_id: str, user: str = DRIVER_ID) -> Any:
        return await self.client.get(f"/conversations/{conversation_id}", headers=as_driver(user))

    async def propose_walk_in(self, conversation_id: str, station_id: str, user: str = DRIVER_ID) -> Any:
        body = {"stationId": station_id, "selectedCarId": CAR_ID}
        return await self.client.post(f"/conversations/{conversation_id}/walk-in-proposals", headers=as_driver(user), json=body)

    async def walk_in_decision(self, verb: str, conversation_id: str, action_id: str, body: dict[str, Any], user: str = DRIVER_ID) -> Any:
        return await self.client.post(f"/conversations/{conversation_id}/walk-in-actions/{action_id}/{verb}", headers=as_driver(user), json=body)

    async def stored(self, conversation_id: str) -> list[dict[str, Any]]:
        """The conversation's actions, oldest first."""
        return await self.database.db["agent_pending_actions"].find({"conversationId": ObjectId(conversation_id)}).sort([("createdAt", 1), ("_id", 1)]).to_list()

    async def read(self, conversation_id: str) -> dict[str, Any]:
        """The conversation's newest action, as a read shows it (which also reconciles)."""
        return (await self.get(conversation_id)).json()["data"]["actions"][0]

    async def delete(self, conversation_id: str, user: str = DRIVER_ID) -> Any:
        return await self.client.delete(f"/conversations/{conversation_id}", headers=as_driver(user))

    # ---------- what was stored ----------

    async def row(self, action_id: str) -> dict[str, Any]:
        return await self.database.db["agent_pending_actions"].find_one({"_id": ObjectId(action_id)})

    async def patch_row(self, action_id: str, fields: dict[str, Any]) -> None:
        await self.database.db["agent_pending_actions"].update_one({"_id": ObjectId(action_id)}, {"$set": fields})

    async def past_deadline(self, action_id: str) -> None:
        """The approval deadline has passed (instead of waiting 5 minutes)."""
        await self.patch_row(action_id, {"expiresAt": datetime.now(UTC) - timedelta(seconds=1)})


async def say(world: World, conversation_id: str, text: str, user: str = DRIVER_ID, **context: Any) -> Any:
    """A chat turn with the car selected, as the web app sends it."""
    body = {"text": text, "clientMessageId": f"chat-{time.monotonic_ns()}", "context": {"selectedCarId": CAR_ID, **context}}
    return await world.client.post(f"/conversations/{conversation_id}/messages", headers=as_driver(user), json=body)
