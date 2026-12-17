"""
The agent reads the payment and charging status EV Spot reports, and nothing more: it parses the server's contract,
survives anything unexpected in it, and has no way to pay, correct or write anything off.
"""

import pytest

from src.modules.action.services.walk_in_errors import walk_in_result_message
from src.modules.evspot.errors import EvSpotUnavailableError
from src.modules.evspot.evspot_api import EvSpotApi
from src.shared.utils.js import rx
from src.test.evspot_mock import CREDS, api_returning

PAYMENT = {"status": "unpaid", "amountDuePaise": 12000, "amountPaidPaise": 0, "revision": 1, "amountBasis": "owner_entered"}
ESTIMATE = {"startSocPercent": 20, "targetSocPercent": 80, "energyKwh": 24, "source": "station_reported_estimate"}
CHARGING = {"state": "finished", "startedAt": "2026-12-10T04:10:00.000Z", "finishedAt": "2026-12-10T05:00:00.000Z", "estimate": ESTIMATE, "delivered": {"energyKwh": 10, "source": "owner_entered"}}
WALK_IN = {
    "id": "64b0000000000000000000a1",
    "active": True,
    "status": "awaiting_payment",
    "stationId": "s1",
    "stationName": "Hub",
    "carLabel": "Nexon",
    "tariffPaisePerKwh": 1200,
    "requestedAt": "2026-12-10T04:00:00.000Z",
    "payment": PAYMENT,
    "charging": CHARGING,
}
BOOKING = {
    "id": "64b0000000000000000000b1",
    "reference": "BKG-00000001",
    "stationId": "s1",
    "stationName": "Hub",
    "startsAt": "2026-12-10T04:00:00.000Z",
    "endsAt": "2026-12-10T05:00:00.000Z",
    "bookedAt": "2026-12-09T04:00:00.000Z",
    "energyKwh": 24,
    "tariffPaisePerKwh": 1200,
    "bookingFeePaise": 3000,
    "estimatedCostPaise": 28800,
    "amountPaise": 3000,
    "refundedPaise": 0,
    "paymentStatus": "paid",
    "status": "awaiting_payment",
    "payment": PAYMENT,
    "charging": {**CHARGING, "estimate": {**ESTIMATE, "source": "booking_request_estimate"}},
}
CLOSED = {**WALK_IN, "active": False, "status": "written_off", "statusNote": "EV Spot support closed this payment. Nothing more is due."}


async def walk_in(value):
    return (await api_returning({"walkIns": [value]})[0].list_walk_ins(CREDS))[0]


async def booking(value):
    return (await api_returning({"bookings": [value]})[0].list_bookings(CREDS))[0]


async def test_parses_a_walk_ins_status_as_sent():
    w = await walk_in(WALK_IN)
    assert w["payment"] == PAYMENT and w["charging"] == CHARGING


async def test_parses_a_bookings_status_keeping_the_estimates_source():
    b = await booking(BOOKING)
    assert b["payment"] == PAYMENT
    assert b["charging"]["estimate"]["source"] == "booking_request_estimate"
    assert b["charging"]["delivered"] == {"energyKwh": 10, "source": "owner_entered"}


async def test_reads_a_session_from_a_server_that_sends_neither_block():
    w = await walk_in({k: v for k, v in WALK_IN.items() if k not in ("payment", "charging")})
    assert w["id"] == WALK_IN["id"] and "payment" not in w and "charging" not in w


async def test_a_malformed_block_is_dropped_the_session_kept():
    w = await walk_in({**WALK_IN, "payment": {"status": 7}, "charging": "soon"})
    assert w["status"] == "awaiting_payment" and "payment" not in w and "charging" not in w


async def test_keeps_values_it_has_never_heard_of():
    odd = {**WALK_IN, "payment": {**PAYMENT, "status": "refunding"}, "charging": {**CHARGING, "state": "paused", "estimate": {**ESTIMATE, "source": "meter_reading"}}}
    w = await walk_in(odd)
    assert (w["payment"]["status"], w["charging"]["state"], w["charging"]["estimate"]["source"]) == ("refunding", "paused", "meter_reading")


async def test_refuses_a_session_status_it_does_not_know():
    for read, value in ((walk_in, WALK_IN), (booking, BOOKING)):
        with pytest.raises(EvSpotUnavailableError) as error:
            await read({**value, "status": "disputed"})
        assert error.value.reason == "bad_response"


async def test_paid_only_when_evspot_says_paid():
    assert (await walk_in({**WALK_IN, "status": "completed"}))["payment"]["status"] != "paid"
    paid = {**PAYMENT, "status": "paid", "amountDuePaise": 0, "amountPaidPaise": 12000}
    assert (await walk_in({**WALK_IN, "status": "completed", "payment": paid}))["payment"]["status"] == "paid"


async def test_reads_written_off_sessions():
    assert (await walk_in(CLOSED))["status"] == "written_off"
    assert (await booking({**BOOKING, "status": "written_off"}))["status"] == "written_off"
    text = walk_in_result_message("written_off")
    assert "closed" in text and "Nothing more is due" in text and not rx("pay now|approve", "i").search(text)


def test_has_no_way_to_pay_correct_or_write_off():
    methods = [m for m in dir(EvSpotApi) if not m.startswith("__")]
    assert [m for m in methods if rx("pay|correct|write_?off|refund|owner|admin", "i").search(m)] == []
