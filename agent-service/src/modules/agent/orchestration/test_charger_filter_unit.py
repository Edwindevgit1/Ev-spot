"""The charger filter on slots is what the driver named, never what the model chose by itself."""

import pytest

from src.modules.agent.orchestration.intent import detect_list_references, named_charger
from src.test.fakes import S1, S2, Api, ScriptedLlm, calls, says
from src.test.turns import ago, orchestrator, shown, turn


async def lookup(text, **model_args):
    """One turn in which the model asks for the second station's slots, with the charger it chose."""
    api = Api()
    llm = ScriptedLlm(calls("get_booking_slots", station=2, date="today", **model_args), says("Here you go."))
    r = await orchestrator(llm, api).run(turn(text, {"lastResults": shown(S1, S2), "lastResultsAt": ago(seconds=1)}))
    return r, api.booking_slots.await_args_list[0].args[1]


@pytest.mark.parametrize("text", ["And the second one?", "What slots are free today at the second one?"])
async def test_a_charger_the_driver_did_not_name_is_dropped(text):
    r, sent = await lookup(text, charger="1")
    assert "chargerIndex" not in sent and "only" not in r.text
    assert "charger: 1 removed (not asked for)" in r.tool_records[0]["normalizations"]


@pytest.mark.parametrize(
    ("text", "model_args"),
    [
        ("Slots on C2 at the second one today?", {"charger": 2}),
        ("Slots on charger 2 at the second one today?", {}),
        ("Free slots on the second charger at the second one today?", {"charger": 1}),
    ],
)
async def test_filters_to_the_charger_named_and_says_so(text, model_args):
    r, sent = await lookup(text, **model_args)
    assert sent["chargerIndex"] == 1 and "charger C2 only" in r.text


def test_reads_one_named_charger():
    assert [named_charger(t) for t in ("charger number 3", "C1 or C2?", "a charger 50 kW or more", "station 2")] == [3, None, None, None]


def test_a_chargers_number_is_never_a_stations():
    assert detect_list_references("is charger number 2 free at the first one?") == {"kind": "refs", "positions": [1], "selected": False}
