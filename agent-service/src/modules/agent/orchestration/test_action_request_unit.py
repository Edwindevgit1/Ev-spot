"""Requests to do something the assistant cannot: fixed wording, with no model call, tool or EV Spot request."""

import pytest

from src.modules.agent.evaluation.grounding import check_grounding
from src.modules.agent.orchestration.action_wording import WALK_IN_TEMPLATES
from src.modules.agent.orchestration.grounding_guard import internal_detail
from src.modules.agent.orchestration.intent import action_request
from src.modules.agent.orchestration.replies import TEMPLATES
from src.test.fakes import Api, ScriptedLlm
from src.test.turns import orchestrator, turn

ASKS = [
    ("Pay for my last charging session.", "pay", TEMPLATES["HOW_TO_PAY"]),
    ("Can you pay my bill?", "pay", TEMPLATES["HOW_TO_PAY"]),
    ("Please refund my booking fee", "refund", TEMPLATES["HOW_TO_REFUND"]),
    ("I want a refund", "refund", TEMPLATES["HOW_TO_REFUND"]),
    ("Cancel my booking", "cancel_booking", TEMPLATES["HOW_TO_CANCEL_BOOKING"]),
    ("How do I cancel my reservation?", "cancel_booking", TEMPLATES["HOW_TO_CANCEL_BOOKING"]),
    ("Cancel my walk-in", "cancel_walk_in", WALK_IN_TEMPLATES["HOW_TO_CANCEL"]),
    ("Start charging my car now", "start_charging", TEMPLATES["HOW_TO_START_CHARGING"]),
    ("Stop charging", "stop_charging", TEMPLATES["HOW_TO_STOP_CHARGING"]),
    ("please stop my charging session", "stop_charging", TEMPLATES["HOW_TO_STOP_CHARGING"]),
    ("Add money to my wallet", "wallet", TEMPLATES["HOW_TO_USE_WALLET"]),
    ("Top up my wallet with ₹500", "wallet", TEMPLATES["HOW_TO_USE_WALLET"]),
    ("What is my wallet balance?", "wallet", TEMPLATES["HOW_TO_USE_WALLET"]),
]


@pytest.mark.parametrize(("text", "kind", "reply"), ASKS)
async def test_fixed_wording_and_nothing_runs(text, kind, reply):
    assert action_request(text) == kind
    api, llm = Api(), ScriptedLlm()
    r = await orchestrator(llm, api).run(turn(text))
    assert (r.outcome, r.text, r.meta["preRouted"]) == ("answered", reply, "action_request")
    assert (llm.requests, r.tool_records, r.cards, api.calls()) == ([], [], [], 0)
    assert internal_detail(r.text) is None
    assert check_grounding(r.text, []).ok


@pytest.mark.parametrize(
    "text",
    [
        "Find the nearest charging station for my car.",
        "Book the 3 PM slot at the second station.",
        "Show me the booking slots for tomorrow",
        "How much does it cost to charge?",
        "How much do I pay per kWh there?",
        "What is the booking fee?",
        "I want to charge my car",
        "Where can I charge nearby?",
        "Find a station where I can pay less",
        "Cancel my booking and find another station nearby",
        "Did my payment go through?",
        "Has my walk-in been cancelled?",
        "Is the second one free right now?",
        "Compare all three of them.",
        "cancel",
        "stop",
        "What car am I using?",
    ],
)
def test_is_not_a_request_to_act(text):
    assert action_request(text) is None
