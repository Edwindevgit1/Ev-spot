"""Composition root. The only place that knows which concrete class implements which interface."""

import time
from dataclasses import dataclass
from types import SimpleNamespace
from typing import Any

from fastapi import FastAPI

from src.app import AppDependencies, create_app
from src.modules.action.repositories.pending_action_repository import PendingActionRepository
from src.modules.action.services.approval_service import ApprovalService
from src.modules.action.services.auto_booking_service import AutoBookingService
from src.modules.action.services.owner_decision_service import OwnerDecisionService
from src.modules.action.services.proposal_service import ProposalService
from src.modules.action.services.reconcile_service import ReconcileService
from src.modules.action.services.walk_in_approval_service import WalkInApprovalService
from src.modules.action.services.walk_in_proposal_service import WalkInProposalService
from src.modules.agent.orchestration.orchestrator import Orchestrator, OrchestratorLimits
from src.modules.agent.orchestration.session_status_reader import SessionStatusReader
from src.modules.agent.tools.index import create_driver_tools
from src.modules.auth.services.driver_auth_service import DriverAuthService
from src.modules.conversation.repositories.conversation_repository import ConversationRepository
from src.modules.conversation.repositories.message_repository import MessageRepository
from src.modules.conversation.repositories.tool_execution_repository import ToolExecutionRepository
from src.modules.conversation.services.conversation_service import ConversationService
from src.modules.evspot.evspot_api import EvSpotApi
from src.modules.evspot.evspot_client import EvSpotClient
from src.modules.health.services.probes import database_probe, evspot_probe, llm_probe
from src.modules.health.services.readiness_service import ReadinessService
from src.modules.llm.providers.ollama_provider import OllamaProvider
from src.shared.utils.logger import Logger

from .db import AgentDatabase
from .env import AgentEnv

# What each part of the service may call on EV Spot. Only the booking approval receives the client whole.
# The model's tools and the conversation service: reads only.
READ_API = ("list_cars", "map_stations", "nearby_stations", "charger_availability", "booking_slots", "driving_route", "favorite_stations")
# Proposals: the reads that check a booking.
PROPOSAL_API = ("list_cars", "charger_availability", "booking_slots", "booking_quote", "wallet_balance")
# Walk-in proposals: the reads that check a walk-in request. Never the write.
WALK_IN_PROPOSAL_API = ("list_cars", "charger_availability", "list_walk_ins")
# Walk-in approval: the same reads, and the walk-in write. Not given to proposals, tools or the booking services.
WALK_IN_APPROVAL_API = ("list_cars", "charger_availability", "list_walk_ins", "create_walk_in")
# Reconciliation and the owner's decisions: list bookings, and close a request key.
RECONCILE_API = ("list_bookings", "close_booking_request")
# The status route's two reads. Not a model tool: the model cannot reach them.
SESSION_READS = ("list_bookings", "list_walk_ins")


def _clock() -> int:
    """Epoch milliseconds."""
    return int(time.time() * 1000)


@dataclass
class Dependencies:
    database: AgentDatabase
    llm_provider: OllamaProvider
    evspot_client: EvSpotClient
    auth_client: EvSpotClient
    station_health: EvSpotClient
    booking_health: EvSpotClient
    wallet_health: EvSpotClient
    app: FastAPI


def build_dependencies(env: AgentEnv) -> Dependencies:
    database = AgentDatabase(env.MONGODB_URI)
    evspot_client = EvSpotClient(
        env.USER_SERVICE_URL,
        env.UPSTREAM_TIMEOUT_MS,
        env.AGENT_SERVICE_KEY,
        booking_url=env.BOOKING_SERVICE_URL,
        wallet_url=env.WALLET_SERVICE_URL,
        station_url=env.STATION_SERVICE_URL,
    )
    # For readiness: the client above asks only the user service for its health.
    station_health = EvSpotClient(env.STATION_SERVICE_URL, env.UPSTREAM_TIMEOUT_MS)
    booking_health = EvSpotClient(env.BOOKING_SERVICE_URL, env.UPSTREAM_TIMEOUT_MS)
    wallet_health = EvSpotClient(env.WALLET_SERVICE_URL, env.UPSTREAM_TIMEOUT_MS)
    # The auth service speaks the same API as the others, so it gets a client of its own. Used to verify sessions only.
    auth_client = EvSpotClient(env.AUTH_SERVICE_URL, env.UPSTREAM_TIMEOUT_MS, env.AGENT_SERVICE_KEY)
    # The one EV Spot client. Only the approval service receives it whole; everything else gets a view with no booking write.
    evspot_api = EvSpotApi(evspot_client)

    def only(*names: str) -> Any:
        return SimpleNamespace(**{n: getattr(evspot_api, n) for n in names})

    read_api, proposal_api, reconcile_api, session_reads = only(*READ_API), only(*PROPOSAL_API), only(*RECONCILE_API), only(*SESSION_READS)
    walk_in_proposal_api, walk_in_approval_api = only(*WALK_IN_PROPOSAL_API), only(*WALK_IN_APPROVAL_API)
    session_status_reader = SessionStatusReader(session_reads.list_bookings, session_reads.list_walk_ins, Logger)
    llm_provider = OllamaProvider(
        env.OLLAMA_URL,
        env.OLLAMA_MODEL,
        env.LLM_TIMEOUT_MS,
        num_ctx=env.OLLAMA_NUM_CTX,
        max_reply_tokens=env.LLM_MAX_REPLY_TOKENS,
        keep_alive=env.OLLAMA_KEEP_ALIVE,
        temperature=env.LLM_TEMPERATURE,
    )
    driver_auth = DriverAuthService(auth_client, Logger)
    readiness = ReadinessService(
        {
            "database": database_probe(database),
            "userService": evspot_probe(evspot_client),
            "stationService": evspot_probe(station_health),
            "authService": evspot_probe(auth_client),
            "bookingService": evspot_probe(booking_health),
            "walletService": evspot_probe(wallet_health),
            "llm": llm_probe(llm_provider),
        },
        env.READINESS_TIMEOUT_MS,
    )
    orchestrator = Orchestrator(
        llm_provider,
        create_driver_tools(read_api, Logger),
        OrchestratorLimits(env.AGENT_MAX_ITERATIONS, env.AGENT_MAX_TOOL_CALLS, env.LLM_TIMEOUT_MS),
        Logger,
        _clock,
        session_status_reader,
    )

    pending_actions = PendingActionRepository(database)
    conversation_repository = ConversationRepository(database)
    # Reconciliation reads bookings and may close a request key; it is given no way to create a booking.
    reconciler = ReconcileService(pending_actions, reconcile_api, Logger, _clock)
    # The only service that creates bookings, on the driver's explicit approval (and the same-key retry of one).
    approvals = ApprovalService(pending_actions, conversation_repository, evspot_api, reconciler, Logger, _clock)
    # The only service that opens walk-ins, on the driver's explicit approval (and the same-key retry of one).
    walk_in_approvals = WalkInApprovalService(pending_actions, conversation_repository, walk_in_approval_api, Logger, _clock)
    # Finds out whether the station rejected or cancelled a booking the agent sent. Reads the driver's bookings only.
    owner_decisions = OwnerDecisionService(pending_actions, reconcile_api, Logger, _clock)

    async def reconcile_conversation(driver: Any, conversation_id: str, request_id: str | None = None) -> None:
        """A conversation read settles an unknown outcome of either kind, each through its own service."""
        await approvals.reconcile_conversation(driver, conversation_id, request_id)
        await walk_in_approvals.reconcile_conversation(driver, conversation_id, request_id)

    ttl, retention = env.ACTION_TTL_SECONDS, env.CONVERSATION_RETENTION_DAYS
    # Books as soon as a date and time are named. It reads like a proposal and sends through the approval service.
    auto_booking = AutoBookingService(pending_actions, conversation_repository, proposal_api, approvals, create_driver_tools(read_api, Logger), ttl, retention, Logger, _clock)
    conversations = ConversationService(
        conversation_repository,
        MessageRepository(database),
        ToolExecutionRepository(database),
        pending_actions,
        orchestrator,
        read_api,
        env.CONVERSATION_RETENTION_DAYS,
        env.AGENT_HISTORY_MESSAGES,
        env.AGENT_TURN_TIMEOUT_MS,
        Logger,
        _clock,
        SimpleNamespace(reconcile_conversation=reconcile_conversation),
        owner_decisions,
        auto_booking,
    )
    app = create_app(
        AppDependencies(
            driver_auth=driver_auth,
            conversations=conversations,
            readiness=readiness,
            turns_per_minute=env.AGENT_TURNS_PER_MINUTE,
            trust_proxy=env.trust_proxy,
            rate_limits=not env.is_test,
            # Proposals read from EV Spot only; these services are given no way to create a booking or open a walk-in.
            proposals=ProposalService(pending_actions, conversation_repository, proposal_api, ttl, retention, Logger, _clock),
            approvals=approvals,
            walk_in_proposals=WalkInProposalService(pending_actions, conversation_repository, walk_in_proposal_api, ttl, retention, Logger, _clock),
            walk_in_approvals=walk_in_approvals,
        )
    )
    return Dependencies(database, llm_provider, evspot_client, auth_client, station_health, booking_health, wallet_health, app)
