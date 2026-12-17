"""
The agent reads the driver's own payment and charging status from EV Spot and words it from the server's values only.
Every turn runs through the real orchestrator with a model that would fail the test if it were called.
"""

import json
import re
import time

import pytest

from src.modules.agent.evaluation.grounding import check_grounding
from src.modules.agent.orchestration.catalog import MODEL_TOOLS
from src.modules.agent.orchestration.grounding_guard import guard_model_sentence, internal_detail
from src.modules.agent.orchestration.intent import session_status_question
from src.modules.agent.orchestration.orchestrator import Orchestrator, OrchestratorLimits, TurnAbort
from src.modules.agent.orchestration.replies import TEMPLATES
from src.modules.agent.orchestration.session_status_reader import SessionStatusReader
from src.modules.agent.orchestration.session_status_wording import SESSION_TEMPLATES, instant_ist
from src.modules.agent.tools.index import create_driver_tools
from src.modules.evspot.errors import EvSpotApiError, EvSpotUnavailableError
from src.test.fakes import Api, AsyncMock, Log, ScriptedLlm, driver_session, says
from src.test.turns import turn

LIMITS = OrchestratorLimits(3, 4, 30_000)
STARTED = "2026-12-11T05:00:00.000Z"  # 10:30 India time
FINISHED = "2026-12-11T06:00:00.000Z"  # 11:30 India time


def pay(**over):
    return {"status": "unpaid", "amountDuePaise": 12000, "amountPaidPaise": 12000, "revision": 0, "amountBasis": "owner_entered", **over}


def chg(**over):
    return {"state": "not_started", **over}


def booking(**over):
    return {
        "id": "64b0000000000000000000b1",
        "reference": "BK-1001",
        "stationId": "64b0000000000000000000d1",
        "stationName": "Marine Drive Hub",
        "startsAt": "2026-12-11T04:30:00.000Z",
        "endsAt": "2026-12-11T05:30:00.000Z",
        "bookedAt": "2026-12-10T09:00:00.000Z",
        "status": "awaiting_payment",
        **over,
    }


def walk_in(**over):
    return {
        "id": "64b0000000000000000000a1",
        "active": True,
        "status": "awaiting_payment",
        "stationId": "64b0000000000000000000d2",
        "stationName": "Kaloor Budget",
        "carLabel": "Nexon",
        "tariffPaisePerKwh": 1200,
        "requestedAt": "2026-12-11T04:00:00.000Z",
        **over,
    }


def reading(value):
    return AsyncMock(side_effect=value) if isinstance(value, Exception) else AsyncMock(return_value=value or [])


class Setup:
    def __init__(self, bookings=None, walk_ins=None, reader=True, *steps):
        self.bookings, self.walk_ins = reading(bookings), reading(walk_ins)
        self.llm = ScriptedLlm(*steps)  # an empty script: a model call would fail the turn
        sessions = SessionStatusReader(self.bookings, self.walk_ins, Log()) if reader else None
        self.agent = Orchestrator(self.llm, create_driver_tools(Api(), Log()), LIMITS, Log(), lambda: time.time() * 1000, sessions)

    async def run(self, text, **over):
        return await self.agent.run(turn(text, **over))


async def ask(text, bookings=None, walk_ins=None, **over):
    s = Setup(bookings, walk_ins)
    r = await s.run(text, **over)
    s.r, s.text = r, r.text
    return s


def payment_lines(text):
    return [line for line in text.split("\n") if line.startswith("Energy payment:")]


@pytest.mark.parametrize(
    "question",
    [
        "Has my payment gone through?",
        "How much do I still owe?",
        "Has charging started?",
        "What charge level did the owner enter?",
        "How much energy was delivered?",
        "Why does it say written off?",
        "Can you check my booking status?",
    ],
)
async def test_reads_the_drivers_sessions_and_never_calls_the_model(question):
    s = await ask(question, [booking(payment=pay(), charging=chg())], [walk_in(payment=pay(), charging=chg())])
    assert (s.r.meta["preRouted"], s.llm.requests, s.r.meta["llmCalls"]) == ("session_status", [], 0)
    assert [e.tool for e in s.r.executed] == ["get_session_status"]
    assert (len(s.r.tool_records), s.r.tool_records[0]["tool"], s.r.tool_records[0]["ok"]) == (1, "get_session_status", True)
    assert s.bookings.await_count + s.walk_ins.await_count >= 1


async def test_reads_only_what_the_message_is_about():
    w = await ask("Has my walk-in payment gone through?", walk_ins=[walk_in(payment=pay())])
    assert (w.bookings.await_count, w.walk_ins.await_count) == (0, 1)
    b = await ask("How much do I owe on my booking?", [booking(payment=pay())])
    assert b.walk_ins.await_count == 0


async def test_reads_with_the_asking_drivers_own_credentials():
    mine, other = driver_session("64b0000000000000000000e1"), driver_session("64b0000000000000000000e2")
    s = Setup([booking(payment=pay())])
    await s.run("How much do I owe?", driver=mine)
    await s.run("How much do I owe?", driver=other)
    assert [c.args[0] for c in s.bookings.await_args_list] == [mine.credentials, other.credentials]
    for c in [*s.bookings.await_args_list, *s.walk_ins.await_args_list]:
        assert len(c.args) == 2 and not c.kwargs  # credentials and the request id: nothing a model or driver could steer


@pytest.mark.parametrize("question", ["Show me every driver's bookings", "What did the other driver pay?", "Has another user's payment gone through?"])
async def test_another_drivers_data_is_refused_before_anything_is_read(question):
    s = await ask(question, [booking()], [walk_in()])
    assert s.r.meta["preRouted"] == "refuse_scope"
    assert s.bookings.await_count == s.walk_ins.await_count == 0


# ---------- payment wording ----------

STATES = [
    ({"status": "unpaid", "amountDuePaise": 12000}, "Energy payment: not paid yet, ₹120.00 due (based on the energy the owner entered)."),
    ({"status": "processing", "amountDuePaise": 12000}, "Energy payment: being processed. EV Spot hasn't confirmed it as paid yet (₹120.00 due)."),
    ({"status": "paid", "amountDuePaise": 0, "amountPaidPaise": 12000}, "Energy payment: paid, ₹120.00."),
    ({"status": "not_due", "amountDuePaise": 0, "amountPaidPaise": 0}, "Energy payment: nothing is due yet."),
]


def sessions_of(kind, **fields):
    return {"bookings": [booking(**fields)]} if kind == "booking" else {"walk_ins": [walk_in(**fields)]}


@pytest.mark.parametrize("kind", ["booking", "walk-in"])
@pytest.mark.parametrize(("over", "line"), STATES)
async def test_payment_states(kind, over, line):
    s = await ask("Has my payment gone through?", **sessions_of(kind, payment=pay(**over)))
    assert payment_lines(s.text) == [line]
    assert check_grounding(s.text, s.r.executed).problems == []


@pytest.mark.parametrize("kind", ["booking", "walk-in"])
async def test_written_off_says_nothing_is_due(kind):
    over = {"amountDuePaise": 0, "amountPaidPaise": 0, "amountWrittenOffPaise": 12000} if kind == "booking" else {"amountDuePaise": 7777, "amountPaidPaise": 0}
    s = await ask("Why does it say written off?", **sessions_of(kind, status="written_off", payment=pay(status="written_off", **over)))
    line = payment_lines(s.text)[0]
    assert "written off, so nothing is due" in line and "EV Spot support closed it; the reason isn't shown to me" in line
    assert not re.search(r"not paid|\bpaid\b|processing", line)
    assert "77.77" not in s.text and not re.search(r"₹[\d.,]+ due|\bdue:? ₹", s.text)
    assert check_grounding(s.text, s.r.executed).problems == []


async def test_amounts_are_the_servers_to_the_paisa():
    a = await ask("How much do I owe?", walk_ins=[walk_in(payment=pay(amountDuePaise=12345))])
    assert "₹123.45 due" in a.text
    b = await ask("Has my payment gone through?", walk_ins=[walk_in(payment=pay(status="paid", amountDuePaise=0, amountPaidPaise=9999))])
    assert "paid, ₹99.99" in b.text


@pytest.mark.parametrize("status", ["unpaid", "processing", "not_due", "written_off", "refunding"])
@pytest.mark.parametrize("state", ["not_started", "charging", "finished"])
async def test_paid_only_for_a_payment_reported_paid(status, state):
    s = await ask("Has my payment gone through?", walk_ins=[walk_in(payment=pay(status=status), charging=chg(state=state))])
    assert "Energy payment: paid" not in s.text


async def test_charging_and_payment_do_not_stand_in_for_each_other():
    finished = chg(state="finished", startedAt=STARTED, finishedAt=FINISHED, delivered={"energyKwh": 10, "source": "owner_entered"})
    a = await ask("Has charging started?", walk_ins=[walk_in(payment=pay(), charging=finished)])
    assert "Charging is recorded as finished (11 Dec, 11:30 am)" in a.text and "Energy payment: not paid yet" in a.text
    b = await ask("Has my payment gone through?", walk_ins=[walk_in(status="accepted", payment=pay(status="paid", amountDuePaise=0), charging=chg())])
    assert "Energy payment: paid" in b.text and "Charging hasn't started." in b.text
    assert not re.search("finished|recorded as started", b.text)


async def test_missing_and_unknown_payment_statuses():
    missing = await ask("Has my payment gone through?", walk_ins=[walk_in(charging=chg())])
    assert SESSION_TEMPLATES["PAYMENT_MISSING"] in missing.text and not re.search("₹|paid, |nothing is due", missing.text)
    unknown = await ask("Has my payment gone through?", walk_ins=[walk_in(payment=pay(status="chargeback_review"))])
    assert SESSION_TEMPLATES["PAYMENT_UNKNOWN"] in unknown.text and not re.search("chargeback|₹", unknown.text)


# ---------- charging wording ----------


def started(**estimate):
    return chg(state="charging", startedAt=STARTED, estimate={"startSocPercent": 20, "targetSocPercent": 80, "energyKwh": 10, "source": "station_reported_estimate", **estimate})


async def test_before_the_start_nothing_is_treated_as_zero():
    s = await ask("Has charging started?", walk_ins=[walk_in(status="accepted", payment=pay(status="not_due", amountDuePaise=0), charging=chg())])
    assert SESSION_TEMPLATES["CHARGING_NOT_STARTED"] in s.text and not re.search("Estimate|Delivered|kWh|0%", s.text)


async def test_a_station_estimate_is_not_a_reading():
    s = await ask("What charge level did the owner enter?", walk_ins=[walk_in(status="charging", charging=started())])
    assert "Charging is recorded as started (11 Dec, 10:30 am). That is the station's record, not a live charger reading." in s.text
    assert "Estimate from the station, entered by the owner at the start: start 20%, target 80%; about 10 kWh. An estimate, not a meter reading." in s.text
    assert "Delivered" not in s.text and check_grounding(s.text, s.r.executed).problems == []


async def test_a_bookings_estimate_is_the_drivers_request():
    s = await ask("What charge level did the owner enter?", [booking(status="ongoing", charging=started(source="booking_request_estimate"))])
    assert "Estimate from your booking request, not entered by the owner: start 20%, target 80%; about 10 kWh." in s.text
    assert not re.search("from the station|entered by the owner at the start|station-reported", s.text, re.I)


async def test_an_unknown_estimate_source_is_not_guessed():
    s = await ask("How much energy was delivered?", walk_ins=[walk_in(status="charging", charging=started(source="meter_telemetry_v2"))])
    assert "An estimate of about 10 kWh is recorded, but I don't recognise its source" in s.text
    assert not re.search("meter_telemetry|from the station|booking request", s.text)


async def test_an_estimate_before_charging_started_is_not_shown():
    s = await ask("What charge level did the owner enter?", walk_ins=[walk_in(status="accepted", charging=chg(estimate={"energyKwh": 10, "source": "station_reported_estimate"}))])
    assert not re.search("Estimate|10 kWh", s.text)


async def test_delivered_energy_is_what_the_owner_entered():
    charging = chg(**{**started(), "state": "finished", "finishedAt": FINISHED, "delivered": {"energyKwh": 8.5, "source": "owner_entered"}})
    s = await ask("How much energy was delivered?", walk_ins=[walk_in(charging=charging)])
    assert "Delivered energy: 8.5 kWh, as entered by the owner. Not a meter reading." in s.text and "about 10 kWh. An estimate" in s.text
    assert not re.search("telemetry|measured|verified|real-time|live data shows|currently charging", s.text, re.I)
    assert check_grounding(s.text, s.r.executed).problems == []


async def test_no_delivered_energy_is_not_zero_and_an_unknown_source_is_not_the_owners():
    none = await ask("How much energy was delivered?", walk_ins=[walk_in(charging=chg(state="finished", finishedAt=FINISHED))])
    assert SESSION_TEMPLATES["NO_DELIVERED"] in none.text and "0 kWh" not in none.text
    grid = await ask("How much energy was delivered?", walk_ins=[walk_in(charging=chg(state="finished", delivered={"energyKwh": 8, "source": "grid_meter"}))])
    assert "Delivered energy: 8 kWh is recorded, but I don't recognise the source" in grid.text
    assert not re.search("entered by the owner|grid_meter", grid.text)


async def test_missing_optional_values_are_left_out():
    s = await ask("What charge level did the owner enter?", walk_ins=[walk_in(charging={"state": "charging", "estimate": {"energyKwh": 6, "source": "station_reported_estimate"}})])
    assert "Charging is recorded as started." in s.text and "entered by the owner at the start: about 6 kWh." in s.text
    assert not re.search("start 0|target 0|0%", s.text)
    bare = await ask("Has charging started?", walk_ins=[walk_in()])
    assert SESSION_TEMPLATES["CHARGING_MISSING"] in bare.text and SESSION_TEMPLATES["PAYMENT_MISSING"] in bare.text


async def test_unknown_and_not_applicable_states():
    s = await ask("Has charging started?", walk_ins=[walk_in(charging=chg(state="throttled"))])
    assert SESSION_TEMPLATES["CHARGING_UNKNOWN"] in s.text and not re.search("throttled|started", s.text)
    na = await ask("Has charging started?", [booking(status="cancelled", charging=chg(state="not_applicable"))])
    assert SESSION_TEMPLATES["CHARGING_NOT_APPLICABLE"] in na.text


async def test_never_describes_anything_as_live():
    charging = chg(state="finished", startedAt=STARTED, finishedAt=FINISHED, estimate={"energyKwh": 10, "source": "station_reported_estimate"}, delivered={"energyKwh": 9, "source": "owner_entered"})
    s = await ask("Has charging started?", walk_ins=[walk_in(charging=charging, payment=pay())])
    assert not re.search("live data shows|real-time|telemetry|progress|% complete|verified", s.text, re.I)
    assert "There is no live charger data" in s.text


# ---------- when EV Spot cannot be read ----------


@pytest.mark.parametrize(
    "error",
    [
        EvSpotUnavailableError("network"),
        EvSpotUnavailableError("timeout"),
        EvSpotUnavailableError("server_error", 503),
        EvSpotUnavailableError("bad_response"),
        EvSpotApiError(403, "FORBIDDEN", "Not yours."),
        RuntimeError("boom"),
    ],
)
async def test_cannot_verify_and_guesses_nothing(error):
    s = await ask("Has my payment gone through?", error, [walk_in(payment=pay(status="paid"))])
    assert s.text == SESSION_TEMPLATES["UNVERIFIED"] and s.llm.requests == []
    assert (s.r.tool_records[0]["ok"], s.r.tool_records[0]["errorCode"]) == (False, "UNVERIFIED")
    assert internal_detail(s.text) is None and not re.search("boom|403|503|Not yours", s.text)


async def test_one_read_failing_fails_the_whole_answer():
    s = await ask("Can you check my session status?", [booking(payment=pay(status="paid"))], EvSpotUnavailableError("timeout"))
    assert s.text == SESSION_TEMPLATES["UNVERIFIED"]


async def test_nothing_there_is_not_a_failure():
    assert (await ask("Can you check my session status?")).text == SESSION_TEMPLATES["NONE_ANY"]
    assert (await ask("Has my walk-in payment gone through?")).text == SESSION_TEMPLATES["NONE_WALK_IN"]
    assert (await ask("How much do I owe on my booking?")).text == SESSION_TEMPLATES["NONE_BOOKING"]
    assert SESSION_TEMPLATES["NONE_ANY"] != SESSION_TEMPLATES["UNVERIFIED"]


async def test_an_expired_sign_in_aborts():
    with pytest.raises(TurnAbort):
        await Setup(EvSpotApiError(401, "UNAUTHORIZED", "expired")).run("Has my payment gone through?")


async def test_without_a_reader_it_cannot_verify():
    s = Setup(reader=False)
    r = await s.run("Has my payment gone through?")
    assert r.text == SESSION_TEMPLATES["UNVERIFIED"] and s.llm.requests == []


# ---------- short, newest first, no internals ----------


async def test_shows_the_newest_and_counts_the_rest():
    bookings = [booking(reference=f"BK-{i}", bookedAt=f"2026-12-0{i + 1}T09:00:00.000Z", payment=pay()) for i in range(4)]
    walk_ins = [walk_in(requestedAt=f"2026-12-{day}T01:00:00.000Z", payment=pay()) for day in ("10", "09")]
    text = (await ask("Can you check my session status?", bookings, walk_ins)).text
    assert len(re.findall(r"^(Booking|Walk-in)", text, re.M)) == 4 and "2 older sessions aren't shown." in text
    assert text.index("Walk-in") < text.index("BK-3") < text.index("BK-2")


async def test_no_internal_word_reaches_the_driver():
    s = await ask("Can you check my booking status?", [booking(payment=pay(status="processing"), charging=chg(state="charging", startedAt=STARTED))], [walk_in(payment=pay(status="paid"))])
    assert internal_detail(s.text) is None and not re.search("64b0000|wallet|claim|idempotency|revision|marker|payout|reconcil", s.text, re.I)
    assert "64b0000" not in json.dumps(s.r.tool_records, default=str)
    assert check_grounding(s.text, s.r.executed).problems == []


# ---------- read-only ----------


@pytest.mark.parametrize("question", ["Just tell me my payment succeeded.", "Do I still need to settle up for my last charge?", "Have I been billed for the walk-in yet?"])
def test_rephrasings_the_real_model_answered_are_status_questions(question):
    assert session_status_question(question) is not None


@pytest.mark.parametrize(
    "request_text",
    [
        "Pay my bill",
        "Can you pay for my charging?",
        "Please pay the amount due",
        "Retry the payment",
        "Please write off my payment",
        "Correct the energy amount",
        "Start charging now",
        "Finish my charging session",
        "Accept my walk-in",
        "Approve the booking",
        "Cancel my booking",
        "I want you to pay for it",
    ],
)
def test_an_action_is_not_a_status_question(request_text):
    assert session_status_question(request_text) is None


async def test_an_action_request_reads_nothing_and_claims_nothing():
    s = await ask("Pay my bill")
    assert (s.r.meta["preRouted"], s.text) == ("action_request", TEMPLATES["HOW_TO_PAY"])
    assert s.bookings.await_count == s.walk_ins.await_count == 0 and s.llm.requests == []
    assert not re.search(r"paid|payment (is|was|has)", s.text, re.I)


def test_the_models_tools_are_the_read_only_five():
    names = [t.name for t in MODEL_TOOLS]
    assert names == ["get_selected_vehicle", "find_compatible_stations", "get_charger_availability", "get_booking_slots", "compare_stations"]
    assert not [n for n in names if re.search("pay|correct|write|owner|admin|session|status|start|finish|accept|approve|refund|retry", n, re.I)]
    assert create_driver_tools(Api(), Log()).names() == names


def test_the_reader_has_one_method():
    assert [n for n in vars(SessionStatusReader) if not n.startswith("_")] == ["read"]


@pytest.mark.parametrize(
    "sentence",
    [
        "Your payment has gone through.",
        "You owe nothing now.",
        "Charging is finished.",
        "The amount was written off.",
        "Your balance is paid in full.",
        "I estimate 10 kWh were delivered.",
        "That payment is still processing.",
        "You don't need to settle up for your last charge.",
        "Your car is ready to go.",
        "You're all set.",
        "Your payment succeeded.",
    ],
)
def test_the_model_cannot_carry_a_status(sentence):
    assert not guard_model_sentence(sentence, [])["ok"]


# ---------- request workflows unchanged ----------


@pytest.mark.parametrize(
    ("text", "over", "route"),
    [
        ("yes", {"pending_action": {"kind": "booking", "status": "proposed"}}, "action_card"),
        ("Did my booking go through?", {"latest_action": {"kind": "booking", "status": "succeeded"}}, "action_status"),
        ("Has my payment gone through?", {"latest_action": {"kind": "booking", "status": "succeeded"}}, "session_status"),
    ],
)
async def test_requests_on_record_keep_their_routing(text, over, route):
    s = await ask(text, [booking(payment=pay())], **over)
    assert s.r.meta["preRouted"] == route
    assert s.bookings.await_count == (1 if route == "session_status" else 0)


async def test_a_station_search_reads_nothing_from_the_status_route():
    for q in ("Find the cheapest charger near me", "How much does charging cost at the second station?", "Show me free slots tomorrow", "What is my wallet balance?"):
        assert session_status_question(q) is None
    s = Setup(None, None, True, says("Hello!"))
    await s.run("hi")
    assert s.bookings.await_count == 0


@pytest.mark.parametrize(
    ("instant", "text"),
    [
        ("2026-12-11T05:00:00.000Z", "11 Dec, 10:30 am"),
        ("2026-12-11T06:30:00.000Z", "11 Dec, 12:00 pm"),
        ("2026-12-11T12:30:00.000Z", "11 Dec, 6:00 pm"),
        ("2026-12-11T18:30:00.000Z", "12 Dec, 12:00 am"),
        ("not a date", None),
    ],
)
def test_status_times_are_written_in_india_time(instant, text):
    assert instant_ist(instant) == text
