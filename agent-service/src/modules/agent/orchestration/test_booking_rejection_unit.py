"""The fixed wording for a booking the station turned down. The driver's own cancellation is never announced."""

import re

from src.modules.agent.orchestration.booking_rejection import REJECTION_OPTIONS, owner_decision_notice


def booking(**over):
    return {
        "id": "64b0000000000000000000b1",
        "reference": "BK-1001",
        "stationId": "64b0000000000000000000d1",
        "stationName": "Marine Drive Hub",
        "startsAt": "2026-12-11T04:30:00.000Z",  # 10:00 India time
        "endsAt": "2026-12-11T05:30:00.000Z",
        "bookedAt": "2026-12-10T09:00:00.000Z",
        "energyKwh": 10,
        "tariffPaisePerKwh": 1200,
        "bookingFeePaise": 5000,
        "estimatedCostPaise": 17000,
        "amountPaise": 5000,
        "refundedPaise": 5000,
        "paymentStatus": "refunded",
        "status": "rejected",
        "statusNote": "Charger 2 is under maintenance that day.",
        **over,
    }


def test_a_rejection():
    assert owner_decision_notice(booking()) == "\n".join(
        [
            "The station owner rejected your booking at Marine Drive Hub for 11 Dec, 10:00 am (BK-1001).",
            'Their reason: "Charger 2 is under maintenance that day."',
            "₹50.00 has been refunded to your wallet.",
            REJECTION_OPTIONS,
        ]
    )


def test_a_cancellation_by_the_station_drops_the_servers_prefix():
    text = owner_decision_notice(booking(status="cancelled", statusNote="Cancelled by the station: Charger 2 has a fault."))
    assert "The station owner cancelled your booking at Marine Drive Hub for 11 Dec, 10:00 am (BK-1001)." in text
    assert 'Their reason: "Charger 2 has a fault."' in text and "Cancelled by the station" not in text


def test_the_drivers_own_cancellation_and_open_bookings_are_never_announced():
    assert owner_decision_notice(booking(status="cancelled", statusNote="Cancelled by the driver.")) is None
    still_open = booking(status="pending", refundedPaise=0)
    del still_open["statusNote"]
    assert owner_decision_notice(still_open) is None


def test_gives_the_owners_words_only():
    text = owner_decision_notice(booking(statusNote=f"Line one\n\nLine two\x07 {'x' * 400}"))
    reason = next(line for line in text.split("\n") if line.startswith("Their reason"))
    assert "\x07" not in reason and len(reason) < 330


def test_no_refund_line_when_nothing_was_refunded_and_no_claims():
    assert "refunded" not in owner_decision_notice(booking(refundedPaise=0))
    text = owner_decision_notice(booking())
    assert not re.search(r"\b(booked|confirmed|approved|paid|deducted|reserved)\b", text, re.I)
    assert text.endswith(REJECTION_OPTIONS)
