"""
The station's decision on a booking the agent sent: found from EV Spot's own booking list, kept on the action once, and
never for the driver's own cancellation, an open booking, another kind of action, or a booking outside the watch window.
"""

from datetime import UTC, datetime

import pytest

from src.modules.action.dtos.action_dto import to_action_dto
from src.modules.action.services.owner_decision_service import OwnerDecisionService
from src.test.fakes import AsyncMock, Log, driver_session

NOW = datetime(2026, 12, 11, 6, tzinfo=UTC).timestamp() * 1000
BOOKING_ID = "64b0000000000000000000b1"
ACTION_ID = "64b0000000000000000000a7"
CREATED = datetime(2026, 12, 10, 9, tzinfo=UTC)


def listed(**over):
    return {
        "id": BOOKING_ID,
        "reference": "BKG-4EAC9477",
        "stationName": "Mariene charger",
        "startsAt": "2026-12-11T04:30:00.000Z",
        "bookingFeePaise": 3000,
        "refundedPaise": 3000,
        "status": "rejected",
        "statusNote": "Charger 2 is under maintenance that day.",
        **over,
    }


def action(**over):
    return {
        "_id": ACTION_ID,
        "kind": "booking",
        "status": "succeeded",
        "createdAt": CREATED,
        "expiresAt": datetime(2026, 12, 10, 9, 10, tzinfo=UTC),
        "paramsHash": "a" * 64,
        "params": {
            "stationId": "64b0000000000000000000d1",
            "carId": "64b0000000000000000000c1",
            "chargerIndex": 1,
            "startsAt": "2026-12-11T04:30:00.000Z",
            "slotDate": "2026-12-11",
            "socCurrent": 20,
            "socTarget": 80,
        },
        "result": {"bookingId": BOOKING_ID, "reference": "BKG-4EAC9477", "bookingStatus": "pending", "bookingFeePaise": 3000},
        **over,
    }


class Actions:
    """The repository's two methods, with the same conditional write."""

    def __init__(self, row):
        self.row, self.recorded = row, 0

    async def list_for_conversation(self, *_):
        return [self.row]

    async def record_owner_decision(self, _driver_id, action_id, decision):
        self.recorded += 1
        row = self.row
        if str(row["_id"]) != action_id or row["kind"] != "booking" or row["status"] != "succeeded" or row["result"].get("ownerDecision"):
            return None
        row["result"].update(decision)
        return row


def setup(row, bookings):
    actions = Actions(row)
    evspot = type("Reads", (), {})()
    evspot.list_bookings = AsyncMock(side_effect=bookings) if isinstance(bookings, Exception) else AsyncMock(return_value=bookings)
    service = OwnerDecisionService(actions, evspot, Log(), lambda: NOW)
    return (lambda: service.record_new_decision(driver_session(), "conv-1")), actions, evspot


async def test_a_rejection_is_found_kept_and_reported_once():
    row = action()
    check, actions, _ = setup(row, [listed()])
    assert (await check())["status"] == "rejected"
    assert {k: row["result"][k] for k in ("ownerDecision", "bookingStatus", "refundedPaise")} == {"ownerDecision": "station_rejected", "bookingStatus": "rejected", "refundedPaise": 3000}
    assert row["status"] == "succeeded"  # the action itself stays succeeded
    assert await check() is None
    assert actions.recorded == 1  # the second read sees the decision already kept


async def test_a_station_cancellation_keeps_its_reason_without_the_prefix():
    row = action()
    check, _, _ = setup(row, [listed(status="cancelled", statusNote="Cancelled by the station: Charger 2 has a fault.", refundedPaise=0)])
    assert (await check())["status"] == "cancelled"
    assert (row["result"]["ownerDecision"], row["result"]["ownerReason"]) == ("station_cancelled", "Charger 2 has a fault.")


@pytest.mark.parametrize(
    "booking",
    [
        listed(status="cancelled", statusNote="Cancelled by the driver."),
        listed(status="pending", statusNote=None, refundedPaise=0),
        listed(id="64b0000000000000000000ff"),
    ],
)
async def test_nothing_to_report(booking):
    row = action()
    check, actions, _ = setup(row, [booking])
    assert await check() is None
    assert actions.recorded == 0 and "ownerDecision" not in row["result"]


@pytest.mark.parametrize(
    "row",
    [
        action(kind="walk_in"),
        action(status="proposed"),
        action(result={"bookingId": BOOKING_ID, "ownerDecision": "station_rejected"}),
        action(params={**action()["params"], "startsAt": "2026-12-08T04:30:00.000Z"}),  # started more than a day ago
    ],
)
async def test_nothing_is_read(row):
    check, _, evspot = setup(row, [listed()])
    assert await check() is None
    assert evspot.list_bookings.await_count == 0


async def test_when_ev_spot_cannot_be_read_the_next_read_tries_again():
    row = action()
    check, _, evspot = setup(row, RuntimeError("timeout"))
    assert await check() is None and "ownerDecision" not in row["result"]
    evspot.list_bookings.side_effect = None
    evspot.list_bookings.return_value = [listed()]
    assert (await check())["status"] == "rejected"


def test_the_card_shows_fixed_wording_with_the_refund():
    result = {
        "bookingId": BOOKING_ID,
        "reference": "BKG-4EAC9477",
        "bookingStatus": "rejected",
        "ownerDecision": "station_rejected",
        "ownerReason": "Charger 2 is under maintenance.",
        "refundedPaise": 3000,
        "bookingFeePaise": 3000,
    }
    dto = to_action_dto(action(result=result, display={}))
    assert dto["status"] == "succeeded"
    assert (dto["result"]["ownerDecision"], dto["result"]["ownerReason"]) == ("station_rejected", "Charger 2 is under maintenance.")
    assert dto["result"]["message"] == "The station rejected your booking request (BKG-4EAC9477). ₹30 has been refunded to your wallet."
