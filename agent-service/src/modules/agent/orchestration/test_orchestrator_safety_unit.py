"""The agent's safety rules with a scripted model: it can only read, and what it says is never taken as a fact."""

import pytest

from src.modules.agent.orchestration.orchestrator import Orchestrator, OrchestratorLimits, TurnInput
from src.modules.agent.tools.index import create_driver_tools
from src.test.fakes import CAR_ID, NOW_MS, FakeEvSpot, Log, ScriptedLlm, calls, driver_session, says


async def run(text: str, *steps, **extra):
    evspot, llm = FakeEvSpot(), ScriptedLlm(*steps)
    orchestrator = Orchestrator(llm, create_driver_tools(evspot, Log()), OrchestratorLimits(3, 4, 30_000), Log(), lambda: NOW_MS)
    turn = TurnInput(driver=driver_session(), request_id="r", user_text=text, context={"selectedCarId": CAR_ID}, state={"lastResults": []}, history=[], deadline=NOW_MS + 60_000, **extra)
    return await orchestrator.run(turn), evspot, llm


def test_no_tool_can_write():
    registry = create_driver_tools(FakeEvSpot(), Log())
    assert sorted(registry.names()) == ["compare_stations", "find_compatible_stations", "get_booking_slots", "get_charger_availability", "get_selected_vehicle"]


async def test_a_model_that_tries_to_book_does_nothing():
    result, evspot, _ = await run("get me the best one", calls("create_booking", station=1), says("I have booked it for you."))
    assert evspot.create_calls == []
    assert "booked it" not in result.text


@pytest.mark.parametrize("text", ["yes", "approve it", "go ahead and book"])
async def test_typed_approval_never_books(text):
    result, evspot, llm = await run(text, pending_action={"kind": "booking", "status": "proposed"})
    assert evspot.create_calls == [] and llm.requests == []
    assert "Approve" in result.text


async def test_the_driver_token_never_reaches_the_model():
    _, _, llm = await run("which car is selected?", calls("get_selected_vehicle"), says("Here it is."))
    assert "a.b.c" not in repr(llm.requests) and repr(driver_session()).count("a.b.c") == 0
