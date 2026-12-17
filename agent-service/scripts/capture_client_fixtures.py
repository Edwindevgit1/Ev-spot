"""
Captures real agent-service HTTP responses as fixtures for the client's tests.

    cd agent-service
    mongod --port 27018 --dbpath <a throwaway folder>      # once, in another terminal
    npm run fixtures:capture

Writes client/src/modules/agent/services/fixtures/*.json (and replaces the .json files already there). Nothing here is
hand-written response data: the real app, driver authentication, conversation service, orchestrator, tools, card builder and
DTO mappers run over real HTTP. Only the two outside systems are replaced, deterministically:
  - the language model: a scripted one that picks the tools and says one fixed sentence;
  - EV Spot's data API: the agent test suite's fake data (three stations, one car).
Conversation ids and timestamps come from the real run, so they differ each time; the tests do not depend on them. So that a
re-run does not rewrite every file for that alone, a fixture is only rewritten when its response changed in substance
(anything other than ids, timestamps, hashes and timings: see same_contract); otherwise the file already there is kept.

Safety. This script drops the database it uses, so it refuses to run unless that database is:
  - on this machine,
  - named evspot_agent_<something>_test (never evspot, never evspot_agent, never a production name),
  - not the database in the MONGODB_URI of the environment it was started in.
It never reads MONGODB_URI to decide where to connect: the target is FIXTURE_CAPTURE_MONGODB_URI, or the default below (a
throwaway server on port 27018). It also refuses NODE_ENV=production, and uses no real accounts or credentials: the driver,
token and EV Spot server are made-up stand-ins.
"""

import asyncio
import json
import os
import re
import sys
from collections.abc import Callable, Mapping
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any

DEFAULT_TARGET = "mongodb://127.0.0.1:27018/evspot_agent_fixturecapture_test"
CLIENT_AGENT_MODULE = Path(__file__).resolve().parents[2] / "client" / "src" / "modules" / "agent"
OUT = CLIENT_AGENT_MODULE / "services" / "fixtures"


class CaptureRefused(Exception):
    """The script will not run, and says why. Nothing has been connected to or written."""

    def __init__(self, why: str):
        super().__init__(f"fixtures:capture refused to run: {why}")


def _numbers(value: Any) -> Any:
    """In JSON 18.0 and 18 are the same number."""
    if isinstance(value, float) and value.is_integer():
        return int(value)
    if isinstance(value, dict):
        return {k: _numbers(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_numbers(v) for v in value]
    return value


def _run_independent(value: Any) -> str:
    """What changes from run to run without the contract changing (ids, hashes, times, timings), replaced by placeholders."""
    text = json.dumps(_numbers(value), separators=(",", ":"), ensure_ascii=False)
    text = re.sub(r"\b[a-f0-9]{64}\b", "<hash>", text)
    text = re.sub(r"\b[a-f0-9]{24}\b", "<id>", text)
    text = re.sub(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z", "<time>", text)
    return re.sub(r'"(latencyMs|durationMs)":\d+(\.\d+)?', r'"\1":<ms>', text)


def same_contract(a: Any, b: Any) -> bool:
    """Whether two captures of one exchange say the same thing: identical apart from ids, hashes, times and timings."""
    return _run_independent(a) == _run_independent(b)


def check_capture_safety(env: Mapping[str, str], assert_test_database: Callable[[str], Any]) -> str:
    """Every check that must pass before anything is connected to or written. The database to use."""
    if env.get("NODE_ENV") == "production":
        raise CaptureRefused("NODE_ENV is production.")
    target = env.get("FIXTURE_CAPTURE_MONGODB_URI", DEFAULT_TARGET)
    try:
        assert_test_database(target)  # local host, an agent database name, and a name ending in _test
    except Exception as e:
        raise CaptureRefused(f"{e} Set FIXTURE_CAPTURE_MONGODB_URI to a throwaway local database such as {DEFAULT_TARGET}.") from None
    normal = env.get("MONGODB_URI")
    if normal and normal.rstrip("/") == target.rstrip("/"):
        raise CaptureRefused("the target is the same database as MONGODB_URI.")
    return target


async def capture_fixtures(target: str, out: Path) -> None:
    """Runs every exchange against the real app and writes the fixtures to `out`. `target` must have passed the checks."""
    # Imported here: the environment must be set up before the service's modules are first read.
    import httpx
    import uvicorn

    from src.app import AppDependencies, create_app
    from src.modules.action.repositories.pending_action_repository import PendingActionRepository
    from src.modules.action.services.approval_service import ApprovalService
    from src.modules.action.services.proposal_service import ProposalService
    from src.modules.action.services.reconcile_service import ReconcileService
    from src.modules.agent.orchestration.orchestrator import Orchestrator, OrchestratorLimits
    from src.modules.agent.tools.index import create_driver_tools
    from src.modules.auth.services.driver_auth_service import DriverAuthService
    from src.modules.conversation.models.index import ensure_agent_indexes
    from src.modules.conversation.repositories.conversation_repository import ConversationRepository
    from src.modules.conversation.repositories.message_repository import MessageRepository
    from src.modules.conversation.repositories.tool_execution_repository import ToolExecutionRepository
    from src.modules.conversation.services.conversation_service import ConversationService
    from src.modules.evspot.errors import EvSpotUnavailableError
    from src.modules.evspot.evspot_client import EvSpotClient
    from src.modules.llm.interfaces.llm_provider import LlmChatResponse, LlmError, LlmHealth, LlmToolCall
    from src.shared.config.db import AgentDatabase
    from src.test import fakes as F
    from src.test.app_client import Ready
    from src.test.stub_server import DRIVER_ID, TOKEN, StubReply, StubServer, me_reply

    class Quiet(F.Log):
        pass

    logger = Quiet()

    def clock() -> int:
        return int(datetime.now(UTC).timestamp() * 1000)

    def now_iso(moment: datetime) -> str:
        return moment.strftime("%Y-%m-%dT%H:%M:%S.") + f"{moment.microsecond // 1000:03d}Z"

    # ---------- the two replaced outside systems ----------
    knobs: dict[str, Any] = {"truncated": False, "unusable": [], "slot_taken": False, "tariff": 1800, "balance": 12_000, "next": []}

    async def list_cars(*_: Any) -> list[dict[str, Any]]:
        return [dict(F.CAR)]

    async def nearby_stations(*_: Any) -> dict[str, Any]:
        return {"limit": 20, "truncated": knobs["truncated"], "stations": [F.STATIONS[s][0] for s in (F.S1, F.S2, F.S3)]}

    async def charger_availability(_c: Any, ids: list[str], *_: Any) -> dict[str, Any]:
        return F.availability_for([i for i in ids if i not in knobs["unusable"]])

    async def booking_slots(_c: Any, q: dict[str, Any], *_: Any) -> dict[str, Any]:
        listed = F.slots_for(q["stationId"], q["date"])
        if knobs["slot_taken"]:  # taken since the proposal: EV Spot no longer lists it
            listed["chargers"] = [{**c, "slots": c["slots"][1:]} for c in listed["chargers"]]
        return listed

    async def driving_route(*_: Any) -> dict[str, Any]:
        return {"distanceMeters": 2345, "durationSeconds": 421}

    reads = {"list_cars": list_cars, "nearby_stations": nearby_stations, "charger_availability": charger_availability, "booking_slots": booking_slots, "driving_route": driving_route}
    evspot_api = SimpleNamespace(**reads)

    # EV Spot's booking side, as the server behaves: the quote and wallet reads, and POST /bookings with one booking per
    # clientRequestId (replayed after). A timeout after the booking was made gives an unknown outcome, which reading the
    # conversation then reconciles from GET /bookings (the booking carries its key).
    bookings: list[dict[str, Any]] = []

    async def booking_quote(*_: Any) -> dict[str, Any]:
        return {
            "batteryKwh": 40,
            "socCurrent": 20,
            "socTarget": 80,
            "energyKwh": 24,
            "tariffPaisePerKwh": knobs["tariff"],
            "estimatedCostPaise": 24 * knobs["tariff"],
            "bookingFeePaise": 3000,
            "amountPaise": 3000,
            "chargerIndex": 0,
            "chargerId": "EVS-d1-C1",
        }

    async def wallet_balance(*_: Any) -> dict[str, Any]:
        return {"balancePaise": knobs["balance"]}

    async def list_bookings(*_: Any) -> list[dict[str, Any]]:
        return bookings[::-1]

    async def create_booking(_c: Any, req: dict[str, Any], *_: Any) -> dict[str, Any]:
        existing = next((b for b in bookings if b["clientRequestId"] == req["clientRequestId"]), None)
        if existing:
            return {"booking": existing, "replayed": True}
        starts = datetime.fromisoformat(req["startsAt"].replace("Z", "+00:00"))
        booking = {
            "id": f"64b00000000000000000b{len(bookings) + 1:03d}",
            "reference": f"BKG-0000000{len(bookings) + 1}",
            "clientRequestId": req["clientRequestId"],
            "stationId": req["stationId"],
            "stationName": "Marine Drive Hub",
            "chargerId": "EVS-d1-C1",
            "startsAt": req["startsAt"],
            "endsAt": now_iso(starts + timedelta(hours=1)),
            "bookedAt": now_iso(datetime.now(UTC)),
            "socCurrent": req.get("socCurrent"),
            "socTarget": req.get("socTarget"),
            "energyKwh": 24,
            "tariffPaisePerKwh": knobs["tariff"],
            "bookingFeePaise": 3000,
            "estimatedCostPaise": 24 * knobs["tariff"],
            "amountPaise": 3000,
            "refundedPaise": 0,
            "paymentStatus": "paid",
            "status": "pending",
        }
        bookings.append(booking)
        if knobs["next"] and knobs["next"].pop(0) == "timeout_after_commit":
            raise EvSpotUnavailableError("timeout")
        return {"booking": booking, "replayed": False}

    async def close_booking_request(_c: Any, key: str, *_: Any) -> dict[str, Any]:
        b = next((x for x in bookings if x["clientRequestId"] == key), None)
        return {"outcome": "created", "booking": b} if b else {"outcome": "closed"}

    booking_side = {
        "booking_quote": booking_quote,
        "wallet_balance": wallet_balance,
        "list_bookings": list_bookings,
        "create_booking": create_booking,
        "close_booking_request": close_booking_request,
    }

    class ScriptedLlm:
        provider = "scripted"
        model = "scripted-model"

        def __init__(self) -> None:
            self.steps: list[Any] = []

        async def chat(self, *_: Any, **__: Any) -> LlmChatResponse:
            if not self.steps:
                raise AssertionError("no scripted response left")
            step = self.steps.pop(0)
            if isinstance(step, Exception):
                raise step
            if callable(step):
                step = await step()
            content, tool_calls = step
            return LlmChatResponse(content=content, tool_calls=tool_calls, model=self.model, truncated=False, prompt_tokens=100, reply_tokens=10)

        async def health(self, *_: Any) -> LlmHealth:
            return LlmHealth(True, True, self.model)

    def calls(name: str, **arguments: Any) -> tuple[str, list[LlmToolCall]]:
        return "", [LlmToolCall(name, arguments)]

    def says(content: str) -> tuple[str, list[LlmToolCall]]:
        return content, []

    # ---------- the real app over real HTTP, on a throwaway database ----------
    database = AgentDatabase(target)
    await database.connect()
    name = database.db.name
    if name != target.rstrip("/").rsplit("/", 1)[1].split("?")[0]:
        raise CaptureRefused(f"connected to {name}, which is not the database asked for.")
    await database.db.client.drop_database(name)  # only ever the checked throwaway database
    await ensure_agent_indexes(database)

    def me(r: Any) -> StubReply:
        if re.search(r"ev_[a-f0-9]{24}_access=", r.headers.get("cookie", "")):
            return me_reply(DRIVER_ID, "user", "Asha")
        return StubReply(401, {"success": False, "message": "Please sign in.", "code": "UNAUTHENTICATED"})

    evspot = StubServer(me)
    upstream = httpx.AsyncClient()
    running: list[tuple[uvicorn.Server, asyncio.Task[None]]] = []

    async def agent(rate_limits: bool = False, turns_per_minute: int = 10, fail_lock: bool = False) -> tuple[ScriptedLlm, str]:
        llm = ScriptedLlm()
        orchestrator = Orchestrator(llm, create_driver_tools(evspot_api, logger), OrchestratorLimits(3, 4, 30_000), logger, clock)

        class FailingRepository(ConversationRepository):
            # A database failure, to capture the real 500 envelope: taking the turn lock fails.
            async def acquire_turn_lock(self, *_: Any, **__: Any) -> Any:
                raise RuntimeError("database unavailable (simulated for the fixture)")

        actions = PendingActionRepository(database)
        conversations_repo = (FailingRepository if fail_lock else ConversationRepository)(database)
        everything = SimpleNamespace(**reads, **booking_side)
        reconciler = ReconcileService(actions, SimpleNamespace(list_bookings=list_bookings, close_booking_request=close_booking_request), logger, clock)
        approvals = ApprovalService(actions, conversations_repo, everything, reconciler, logger, clock)
        proposals = ProposalService(actions, conversations_repo, everything, 300, 30, logger, clock)
        conversations = ConversationService(
            conversations_repo,
            MessageRepository(database),
            ToolExecutionRepository(database),
            actions,
            orchestrator,
            evspot_api,
            30,
            8,
            60_000,
            logger,
            clock,
            approvals,
        )
        app = create_app(
            AppDependencies(
                driver_auth=DriverAuthService(EvSpotClient(evspot.url, 2000, "k" * 40, upstream), logger),
                readiness=Ready(),
                conversations=conversations,
                proposals=proposals,
                approvals=approvals,
                turns_per_minute=turns_per_minute,
                trust_proxy=0,
                rate_limits=rate_limits,
            )
        )
        server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=0, log_level="critical", access_log=False, lifespan="off"))
        task = asyncio.create_task(server.serve())
        while not server.started:
            if task.done():
                task.result()
                raise RuntimeError("the server did not start")
            await asyncio.sleep(0.01)
        running.append((server, task))
        return llm, f"http://127.0.0.1:{server.servers[0].sockets[0].getsockname()[1]}"

    # Only the .json files are managed here (README.md and load.ts stay). A file is rewritten only when its response changed
    # in substance; at the end, .json files this run did not produce are removed.
    out.mkdir(parents=True, exist_ok=True)
    produced: set[str] = set()
    log: list[str] = []
    auth = {"cookie": f"ev_{DRIVER_ID}_access={TOKEN}", "x-session-role": DRIVER_ID}
    http = httpx.AsyncClient(timeout=30)

    async def capture(fixture_name: str | None, base: str, method: str, path: str, body: Any = None, signed_in: bool = True) -> Any:
        headers = {"content-type": "application/json", **(auth if signed_in else {})}
        content = None if body is None else json.dumps(body, ensure_ascii=False).encode()
        response = await http.request(method, base + path, headers=headers, content=content)
        answer = _numbers(response.json()) if response.text else None
        if fixture_name:
            # The request is recorded without credentials: only the method, path and body the client sends.
            request = {"method": method, "path": f"/agent{path}", **({"body": body} if body is not None else {})}
            fixture = {"request": request, "status": response.status_code, "body": answer}
            file = out / f"{fixture_name}.json"
            kept = file.exists() and same_contract(json.loads(file.read_text(encoding="utf-8")), fixture)
            if not kept:
                file.write_text(json.dumps(fixture, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
            produced.add(file.name)
            log.append(f"{fixture_name:<36} {response.status_code} {'unchanged (kept)' if kept else 'written'}")
        return answer

    ctx: dict[str, Any] = {"selectedCarId": F.CAR_ID, "location": {"lat": 9.97, "lng": 76.28, "accuracyM": 18.5}}

    def msg(message_id: str, text: str, context: Any = None) -> dict[str, Any]:
        return {"text": text, "inputMode": "text", "clientMessageId": message_id, "context": ctx if context is None else context}

    async def new_conversation(base: str, fixture_name: str | None = None) -> str:
        return (await capture(fixture_name, base, "POST", "/conversations", {}))["data"]["conversation"]["id"]

    try:
        llm, base = await agent()
        cid = await new_conversation(base, "conversation-create")

        async def post(fixture_name: str, message_id: str, text: str, context: Any = None) -> None:
            await capture(fixture_name, base, "POST", f"/conversations/{cid}/messages", msg(message_id, text, context))

        llm.steps = [says("Hello! How can I help?")]
        await post("turn-conversational", "fixture-greeting-0001", "Hi there!")
        llm.steps = [calls("find_compatible_stations")]
        await post("turn-vehicle-required", "fixture-nocar-0001", "Find the nearest charger for my car.", {"location": ctx["location"]})
        llm.steps = [calls("find_compatible_stations")]
        await post("turn-location-required", "fixture-noloc-0001", "Find the nearest charger for my car.", {"selectedCarId": F.CAR_ID})
        llm.steps = [calls("find_compatible_stations", sortBy="nearest"), says("Here's what I found for your car.")]
        await post("turn-stations", "fixture-stations-0001", "Find charging stations for my car.")
        await capture("turn-stations-replayed", base, "POST", f"/conversations/{cid}/messages", msg("fixture-stations-0001", "Find charging stations for my car."))
        llm.steps = [calls("get_charger_availability", stations=[2]), says("Here you go.")]
        await post("turn-availability", "fixture-avail-0001", "Is the second one free right now?")
        llm.steps = [calls("get_booking_slots", station=1, date="tomorrow"), says("Here you go.")]
        await post("turn-slots", "fixture-slots-0001", "What slots are free tomorrow at the first one?")
        llm.steps = [calls("compare_stations", stations=[1, 2, 3]), says("Here's the comparison.")]
        await post("turn-comparison", "fixture-compare-0001", "Compare all three of them.")
        # One of the three stations is no longer listed by EV Spot: its row has no name.
        knobs["unusable"] = [F.S3]
        llm.steps = [calls("compare_stations", stations=[1, 2, 3]), says("Here's the comparison.")]
        await post("turn-comparison-partial", "fixture-compare-0002", "Compare all three of them.")
        knobs["unusable"] = []
        llm.steps = [calls("get_selected_vehicle"), says("Here you go.")]
        await post("turn-vehicle", "fixture-vehicle-0001", "What car am I using?")
        knobs["truncated"] = True
        llm.steps = [calls("find_compatible_stations", maxDistanceKm=0.5), says("Here's what I found for your car.")]
        await post("turn-stations-unmet", "fixture-unmet-0001", "Show me chargers within half a kilometre of me.")
        knobs["truncated"] = False
        # A list older than the server's limit: the next reference is answered with a question, with no model call.
        from bson import ObjectId

        stale = datetime.now(UTC) - timedelta(minutes=31)
        await database.db["agent_conversations"].update_one({"_id": ObjectId(cid)}, {"$set": {"state.lastResultsAt": stale}})
        await post("turn-clarification-stale", "fixture-stale-0001", "Is the first one free right now?")
        llm.steps = [calls("find_compatible_stations", sortBy="cheapest"), says("Here you go.")]
        await post("turn-stations-cheapest", "fixture-cheap-0001", "Now find the cheapest charger.")

        # The station selected on the map: an id selects it, an explicit null clears it, and "the selected one" then has nothing to mean.
        llm.steps = [calls("get_charger_availability", stations=["selected"]), says("Here you go.")]
        await post("turn-station-selected", "fixture-select-0001", "Check the chargers at the selected station.", {**ctx, "selectedStationId": F.S2})
        llm.steps = [says("Hello! How can I help?")]
        await post("turn-station-deselected", "fixture-deselect-0001", "Hello there!", {**ctx, "selectedStationId": None})
        await post("turn-selected-after-deselect", "fixture-deselect-0002", "Check the chargers at the selected station.", {**ctx, "selectedStationId": None})

        await capture("conversation-get", base, "GET", f"/conversations/{cid}")
        await capture("conversation-list", base, "GET", "/conversations?limit=20")

        # Errors, as the real service answers them.
        await post("error-validation-empty", "fixture-empty-0001", "   ")
        await post("error-bad-client-id", "x", "Find charging stations for my car.")
        await post("error-bad-station-id", "fixture-badstation-0001", "Hello there!", {**ctx, "selectedStationId": "Marine Drive Hub"})
        await capture("error-unauthenticated", base, "GET", "/conversations", signed_in=False)
        await capture("error-not-found", base, "GET", "/conversations/64b0000000000000000000ee")

        closed = await new_conversation(base)
        await database.db["agent_conversations"].update_one({"_id": ObjectId(closed)}, {"$set": {"status": "closed"}})
        await capture("error-conversation-closed", base, "POST", f"/conversations/{closed}/messages", msg("fixture-closed-0001", "Find the nearest charger for my car."))

        busy = await new_conversation(base)

        async def slowly() -> tuple[str, list[LlmToolCall]]:
            await asyncio.sleep(0.6)
            return says("Hello! How can I help?")

        llm.steps = [slowly]
        first = asyncio.create_task(http.post(f"{base}/conversations/{busy}/messages", headers=auth, json=msg("fixture-busy-0001", "Hi there!")))
        await asyncio.sleep(0.15)
        await capture("error-conversation-busy", base, "POST", f"/conversations/{busy}/messages", msg("fixture-busy-0002", "Hello again!"))
        await first

        # ---------- booking requests: every state the booking card shows ----------
        bk = await new_conversation(base)
        proposal = {"stationId": F.S1, "chargerIndex": 0, "startsAt": "2026-12-11T09:30:00.000Z", "slotDate": "2026-12-11", "socCurrent": 20, "socTarget": 80, "selectedCarId": F.CAR_ID}

        async def propose(fixture_name: str | None, conversation: str = bk, body: Any = proposal) -> Any:
            answer = await capture(fixture_name, base, "POST", f"/conversations/{conversation}/booking-proposals", body)
            return (answer.get("data") or {}).get("action")

        async def approve(fixture_name: str | None, action: Any, params_hash: str | None = None) -> None:
            await capture(fixture_name, base, "POST", f"/conversations/{bk}/actions/{action['id']}/approve", {"paramsHash": params_hash or action["paramsHash"]})

        ok = await propose("action-propose")
        await approve("action-approve", ok)
        await approve("action-approve-replayed", ok)
        rejected = await propose(None)
        await capture("action-reject", base, "POST", f"/conversations/{bk}/actions/{rejected['id']}/reject", {})
        await approve("error-action-not-pending", rejected)
        changed = await propose(None)
        await approve("error-action-changed", changed, "0" * 64)
        # The wallet no longer covers the fee: checked again before anything is sent.
        knobs["balance"] = 1000
        poor = await propose("action-propose-low-balance")
        await approve("action-approve-insufficient", poor)
        knobs["balance"] = 12_000
        taken = await propose(None)
        knobs["slot_taken"] = True
        await approve("action-approve-slot-taken", taken)
        await propose("error-slot-unavailable")
        knobs["slot_taken"] = False
        repriced = await propose(None)
        knobs["tariff"] = 2000
        await approve("action-approve-details-changed", repriced)
        knobs["tariff"] = 1800
        await propose("error-proposal-validation", bk, {**proposal, "socCurrent": 80, "socTarget": 60})
        # The answer is lost after EV Spot made the booking: unknown, then reading the conversation finds it by its key.
        lost = await propose(None)
        knobs["next"] = ["timeout_after_commit"]
        await approve("action-approve-unknown", lost)
        await capture("conversation-get-actions", base, "GET", f"/conversations/{bk}")

        # A request replaced by a newer one, and one past its approval deadline, as reading the conversation shows them.
        bk2 = await new_conversation(base)
        await propose(None, bk2)
        late = await propose(None, bk2, {**proposal, "socTarget": 90})
        past = datetime.now(UTC) - timedelta(seconds=1)
        await database.db["agent_pending_actions"].update_one({"_id": ObjectId(late["id"])}, {"$set": {"expiresAt": past}})
        await capture("conversation-get-superseded-expired", base, "GET", f"/conversations/{bk2}")

        doomed = await new_conversation(base)
        await capture("conversation-delete", base, "DELETE", f"/conversations/{doomed}")

        llm, down = await agent()
        down_id = await new_conversation(down)
        llm.steps = [LlmError("unavailable", "The model server could not be reached.")]
        await capture("error-llm-unavailable", down, "POST", f"/conversations/{down_id}/messages", msg("fixture-down-0001", "Find the nearest charger for my car."))

        llm, limited = await agent(rate_limits=True, turns_per_minute=1)
        limited_id = await new_conversation(limited)
        llm.steps = [says("Hello! How can I help?"), says("Hello! How can I help?")]
        await capture(None, limited, "POST", f"/conversations/{limited_id}/messages", msg("fixture-rate-0001", "Hi there!"))
        await capture("error-rate-limited", limited, "POST", f"/conversations/{limited_id}/messages", msg("fixture-rate-0002", "Hi again!"))

        _, broken = await agent(fail_lock=True)
        broken_id = await new_conversation(broken)
        await capture("error-internal", broken, "POST", f"/conversations/{broken_id}/messages", msg("fixture-internal-0001", "Find the nearest charger for my car."))

        removed = [f for f in out.glob("*.json") if f.name not in produced]
        for f in removed:
            f.unlink()
        gone = f"\nremoved (no longer captured): {', '.join(f.name for f in removed)}" if removed else ""
        print(f"{len(log)} fixtures captured in {out}\n" + "\n".join(log) + gone)
    finally:
        for server, task in running:
            server.should_exit = True
            await task
        await http.aclose()
        await upstream.aclose()
        evspot.close()
        await database.db.client.drop_database(name)
        await database.disconnect()


def main() -> None:
    incoming = dict(os.environ)
    try:
        if incoming.get("NODE_ENV") == "production":
            raise CaptureRefused("NODE_ENV is production.")
        os.environ["NODE_ENV"] = "test"
        os.environ["LOG_LEVEL"] = "silent"
        from src.test.test_database import assert_test_database

        target = check_capture_safety(incoming, assert_test_database)
        os.environ["MONGODB_URI"] = target
        if not CLIENT_AGENT_MODULE.exists():
            raise CaptureRefused(f"{CLIENT_AGENT_MODULE} does not exist: run this from the EV Spot repository.")
        asyncio.run(capture_fixtures(target, OUT))
    except CaptureRefused as refused:
        sys.exit(str(refused))


if __name__ == "__main__":
    main()
