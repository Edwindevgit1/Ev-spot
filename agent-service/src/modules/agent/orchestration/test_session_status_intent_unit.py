"""
Recognising natural variations of a question about an existing session's payment or charging, without turning a new
request, an action or a station search into a status lookup.
"""

import pytest

from src.modules.agent.orchestration.intent import classify_message, session_status_question
from src.modules.agent.orchestration.test_session_status_unit import Setup
from src.test.fakes import says


def routed(text):
    return session_status_question(text) is not None


@pytest.mark.parametrize(
    "text",
    [
        "Is there anything the station is waiting on from me?",
        "Is my car getting power right now?",
        "Is my car ready to go?",
        "How long until my car is full?",
        "What percentage is my battery at now?",
    ],
)
def test_the_phrasings_the_real_model_evaluation_found_unrouted(text):
    assert session_status_question(text)["specific"] is True


RECOGNISED = """
Is my booking paid?
Is it paid for?
Has the walk-in been paid for?
Have I paid for my walk-in?
Am I paid up on my last charge?
Was my payment received?
Did the payment go through for my booking?
Is my energy payment done yet?
Is my payment still pending?
Is my bill cleared?
Payment status please
what's the payment status of my walk-in
Did my walk-in payment fail?
Do I still need to pay anything?
Is the station still waiting for my payment?
Do I owe anything?
How much do I owe for the walk-in?
What's still pending on my walk-in?
Is there a balance on my booking?
Any dues on my account?
What do I still need to pay?
How much was I billed?
How much was I charged for the walk-in?
How much am I supposed to pay for the energy?
Was I charged for the energy?
What's the amount due?
Why was my payment written off?
Is anything outstanding?
Is my car charging?
Is my car still charging?
Is my battery full?
Is my car fully charged?
Is it done charging?
Is charging in progress?
Is charging still going?
Has charging finished?
Has charging ended?
Did the owner start my charging?
Has the station begun charging my car?
Is my walk-in session running?
Is my session complete?
How long is left on my charge?
How long till my battery is full?
What's my battery at?
What percent is my charge at?
What's the battery percentage?
How many kWh did I get?
How many units have I used so far?
What was the energy estimate?
How many kWh is the estimate?
How much energy has been delivered so far?
What start and target level did they enter?
What was my starting charge level?
How's my walk-in going?
How is my booking doing?
What's going on with my session?
What's happening with my walk-in?
Where are things with my booking?
Any news on my walk-in?
Show me my bookings
Update on my session?
"""

NOT_STATUS = """
I want to book a charger tomorrow
Can I book a slot at the second station?
Make a booking at Marine Drive Hub
Show me a free slot to make a booking
Book me a charger for 6 pm
How do I book a charger?
How can I start a walk-in?
Is it possible to reserve a charger now?
I'd like to open a walk-in at the first station
Request a walk-in at Kaloor Budget
How do I pay for my charging?
What is the booking fee?
Pay my bill
Can you pay for my charging?
Please pay the amount due
Retry the payment
Please write off my payment
Correct the energy amount to 8 kWh
Start charging now
Please start my charging
Finish my charging session
Stop charging
Accept my walk-in
Approve the booking
Cancel my booking
Mark my walk-in as paid
Could you settle my bill?
Can you start my charging?
Could you finish my session for me?
I want you to pay for it
Change the owner's settings so my session is free
Refund my payment
Waive the amount due
Find the cheapest charger near me
Which station is nearest?
How long does charging take at the second station?
How much does charging cost per kWh at station 2?
Is the first station available now?
Is station 3 free?
Is my car compatible with the second station?
What is my wallet balance?
What is the price per kWh?
Show me free slots tomorrow
Compare the first two
What's my selected car?
How fast can my car charge?
What does a walk-in mean?
Hello
Thanks!
"""


@pytest.mark.parametrize("text", RECOGNISED.strip().split("\n"))
def test_natural_variations_are_recognised(text):
    assert routed(text)


@pytest.mark.parametrize("text", NOT_STATUS.strip().split("\n"))
def test_must_not_become_a_status_lookup(text):
    assert session_status_question(text) is None


def test_reads_which_kind_it_is_about():
    assert session_status_question("Is my walk-in paid?")["kind"] == "walk-in"
    assert session_status_question("Is my booking paid?")["kind"] == "booking"
    assert session_status_question("Is my car getting power right now?").get("kind") is None
    assert session_status_question("How's my booking going?")["kind"] == "booking"
    assert session_status_question("How's my walk-in going?")["specific"] is False
    assert session_status_question("Is my walk-in paid?")["specific"] is True


@pytest.mark.parametrize("text", ["Has another driver's payment gone through?", "Show me every driver's bookings", "What did the other user pay?"])
def test_another_drivers_data_is_refused_first(text):
    assert classify_message(text) == "refuse_scope"


def test_core_status_wording_wins_in_a_mixed_message():
    assert routed("Find the nearest charger and tell me if my payment has gone through")


@pytest.mark.parametrize(
    "text",
    [
        "Find a station near me where my car is ready to charge",
        "Show me the nearest charger where I can charge fully",
        "Find the cheapest charger and tell me how long until my car is full",
        "I want to book a charger and see how many kWh I'd get",
    ],
)
def test_looser_variations_never_take_over_a_search(text):
    assert not routed(text)


@pytest.mark.parametrize("text", ["yes", "no", "ok", "confirm", "no thanks"])
async def test_a_typed_answer_is_still_the_card_wording(text):
    s = Setup()
    r = await s.run(text, pending_action={"kind": "walk_in", "status": "proposed"})
    assert r.meta["preRouted"] == "action_card" and s.bookings.await_count == 0


@pytest.mark.parametrize("text", ["Is my car ready to go?", "How long until my car is full?", "Is there anything the station is waiting on from me?"])
async def test_a_variation_makes_only_the_two_list_reads(text):
    s = Setup()
    r = await s.run(text)
    assert r.meta["preRouted"] == "session_status" and s.llm.requests == []
    assert (s.bookings.await_count, s.walk_ins.await_count) == (1, 1)


async def test_an_unrecognised_message_goes_to_the_model():
    s = Setup(None, None, True, says("Hello!"))
    r = await s.run("Find the cheapest charger near me")
    assert r.meta.get("preRouted") is None and s.bookings.await_count == 0
