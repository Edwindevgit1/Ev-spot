"""The turn's deadline ends lookups on time. An approval's write is never inside one."""

import asyncio
import time

from src.modules.agent.orchestration.orchestrator import Orchestrator, OrchestratorLimits
from src.modules.agent.orchestration.replies import TEMPLATES
from src.modules.agent.orchestration.session_status_reader import SessionStatusReader
from src.modules.agent.tools.index import create_driver_tools
from src.modules.evspot.errors import EvSpotUnavailableError
from src.modules.evspot.evspot_client import EvSpotClient
from src.shared.utils.turn_deadline import turn_remaining, with_turn_deadline
from src.test.fakes import CAR_ID, Api, AsyncMock, Log, ScriptedLlm, many, says
from src.test.stub_server import StubReply, StubServer
from src.test.turns import turn

BUDGET_MS = 2500  # a little over the least a model call needs: the turn starts one, then runs out during the lookup
LIMITS = OrchestratorLimits(3, 4, 30_000)


async def never(*_):
    await asyncio.Event().wait()


def budget(text):
    return turn(text, context={"selectedCarId": CAR_ID, "location": {"lat": 9.97, "lng": 76.28}}, deadline=time.time() * 1000 + BUDGET_MS)


async def timed(work):
    started = time.monotonic()
    return await work, (time.monotonic() - started) * 1000


async def test_a_lookup_that_never_returns_ends_the_turn_on_time():
    api = Api(list_cars=AsyncMock(side_effect=never))
    llm = ScriptedLlm(many(("get_selected_vehicle", {}), ("find_compatible_stations", {})), says("unused"))
    agent = Orchestrator(llm, create_driver_tools(api, Log()), LIMITS, Log())
    r, ms = await timed(agent.run(budget("What car am I using?")))
    assert ms < BUDGET_MS + 1000
    assert (r.outcome, r.text) == ("fallback", TEMPLATES["TIMED_OUT"])
    assert [t["errorCode"] for t in r.meta["toolCalls"]] == ["TURN_TIMEOUT", "TURN_TIMEOUT"]
    assert api.list_cars.await_count == 1 and len(llm.requests) == 1  # the second tool was never started


async def test_a_status_question_whose_read_never_returns_ends_unverified():
    reader = SessionStatusReader(never, never, Log())
    agent = Orchestrator(ScriptedLlm(), create_driver_tools(Api(), Log()), LIMITS, Log(), lambda: time.time() * 1000, reader)
    r, ms = await timed(agent.run(budget("Has my payment gone through?")))
    assert ms < BUDGET_MS + 1000
    assert (r.tool_records[0]["tool"], r.tool_records[0]["ok"]) == ("get_session_status", False)
    assert "paid" not in r.text.lower().split()


async def test_an_evspot_request_open_at_the_deadline_is_ended():
    server = StubServer(lambda _: StubReply(200, {"success": True, "message": "ok", "data": {}}, delay_ms=5_000))
    client = EvSpotClient(server.url, 60_000)

    async def call():
        try:
            await client.request("/cars")
        except EvSpotUnavailableError as e:
            return e.reason
        return "answered"

    reason, ms = await timed(with_turn_deadline(200, call))
    assert reason == "timeout" and ms < 1500
    await client.close()
    server.close()


def test_outside_a_turn_there_is_no_deadline():
    assert turn_remaining() is None
