"""
Booking proposals over HTTP, the conversation read with its actions, and conversation deletion. Real driver authentication
against a stub EV Spot server, a throwaway database, and a fake EV Spot data API (which also proves no booking is made).
"""

import asyncio
import json
import time
from datetime import UTC, datetime, timedelta

import pytest
from bson import ObjectId

from src.modules.action.action_constants import ACTION_CLAIM_LEASE_MS
from src.modules.action.rules.booking_params import parse_booking_params
from src.modules.evspot.errors import EvSpotApiError, EvSpotUnavailableError
from src.test.action_fixtures import build, database, evspot, world  # noqa: F401
from src.test.action_world import BODY, as_driver, quote, say
from src.test.fakes import CAR, CAR_ID, S1, Api, AsyncMock, ScriptedLlm, says, slots_for
from src.test.stub_server import DRIVER_ID, OTHER_DRIVER_ID, OWNER_ID, TOKEN

DATABASE = "evspot_agent_proposals_test"
HASH = parse_booking_params({**{k: v for k, v in BODY.items() if k != "selectedCarId"}, "carId": CAR_ID})[1]


async def claim(world, action_id, cid, request_id="approve-1", now=None):
    return await world.actions.claim(DRIVER_ID, cid, action_id, HASH, request_id, now or datetime.now(UTC), ACTION_CLAIM_LEASE_MS)


async def proposal(world, cid=None, **over):
    cid = cid or await world.new_conversation()
    res = await world.propose_again(cid, **over)
    assert res.status_code == 201, res.text
    return cid, res.json()["data"]["action"]


async def statuses(world, cid):
    return [a["status"] for a in await world.stored(cid)]


async def conversations_left(world, cid):
    return await world.database.db["agent_conversations"].count_documents({"_id": ObjectId(cid)})


def long_ago():
    return datetime.now(UTC) - timedelta(milliseconds=ACTION_CLAIM_LEASE_MS + 1000)


# ---------- proposing ----------


async def test_a_proposal_is_bound_to_the_exact_params_with_ev_spots_figures(world):
    cid = await world.new_conversation()
    before = time.time()
    res = await world.propose_again(cid)
    assert res.status_code == 201
    a = res.json()["data"]["action"]
    assert (a["kind"], a["status"], a["paramsHash"]) == ("booking", "proposed", HASH)
    expected = {
        "stationId": S1,
        "stationName": "Marine Drive Hub",
        "carId": CAR_ID,
        "chargerIndex": 0,
        "chargerId": "EVS-d1-C1",
        "connectorType": "CCS2",
        "powerKw": 50,
        "startsAt": "2026-12-11T09:30:00.000Z",
        "endsAt": "2026-12-11T10:30:00.000Z",
        "slotDate": "2026-12-11",
        "socCurrent": 20,
        "socTarget": 80,
        "energyKwh": 24,
        "tariffPaisePerKwh": 1800,
        "estimatedCostPaise": 43200,
        "bookingFeePaise": 3000,
    }
    assert a["booking"] == expected
    assert (a["wallet"]["balancePaise"], a["wallet"]["sufficient"]) == (12000, True)
    assert a["notice"] == "Pay now: ₹30 booking fee. Charging cost is paid after charging. The station must confirm."
    assert "result" not in a
    expires = datetime.fromisoformat(a["expiresAt"]).timestamp()
    assert before + 300 - 0.05 <= expires <= time.time() + 300 + 0.05

    [row] = await world.stored(cid)
    assert str(row["driverId"]) == DRIVER_ID and row["live"] is True
    assert world.reads.booking_slots.await_args.args[1] == {"stationId": S1, "carId": CAR_ID, "date": "2026-12-11", "chargerIndex": 0}
    assert world.quote.await_args.args[1] == {"stationId": S1, "carId": CAR_ID, "socCurrent": 20, "socTarget": 80, "chargerIndex": 0}
    for mock in (world.reads.list_cars, world.reads.charger_availability, world.reads.booking_slots, world.quote, world.wallet):
        assert mock.await_args.args[0].session_key == DRIVER_ID
    assert world.bookings.create_booking.await_count == world.bookings.list_bookings.await_count == 0
    assert TOKEN not in json.dumps(row, default=str)


async def test_a_short_wallet_is_shown_and_still_proposed(world):
    world.wallet.return_value = {"balancePaise": 1000}
    _, a = await proposal(world)
    assert (a["wallet"]["balancePaise"], a["wallet"]["sufficient"]) == (1000, False)


@pytest.mark.parametrize(
    "change",
    [
        {"selectedCarId": None},
        {"socCurrent": 60, "socTarget": 60},
        {"socCurrent": 100, "socTarget": 100},
        {"startsAt": "2026-12-11T09:30:00"},
        {"slotDate": "11-12-2026"},
        {"chargerIndex": 21},
        {"pricePaise": 1},
        {"driverId": OTHER_DRIVER_ID},
        {"approved": True},
        {"stationId": "abc"},
    ],
)
async def test_refuses_a_bad_body_and_stores_nothing(world, change):
    cid = await world.new_conversation()
    body = {k: v for k, v in {**BODY, **change}.items() if v is not None}
    res = await world.client.post(f"/conversations/{cid}/booking-proposals", headers=as_driver(), json=body)
    assert (res.status_code, res.json()["code"]) == (400, "VALIDATION")
    assert await world.stored(cid) == [] and world.reads.list_cars.await_count == 0


async def test_needs_a_signed_in_driver(world):
    cid = await world.new_conversation()
    assert (await world.client.post(f"/conversations/{cid}/booking-proposals", json=BODY)).status_code == 401
    assert (await world.propose_again(cid, OWNER_ID)).status_code == 403
    assert await world.stored(cid) == []


async def test_another_drivers_conversation_is_not_found(world):
    cid = await world.new_conversation()
    assert (await world.propose_again(cid, OTHER_DRIVER_ID)).status_code == 404
    assert world.reads.list_cars.await_count == 0 and await world.stored(cid) == []
    assert (await world.propose_again(str(ObjectId()))).status_code == 404


async def refused(world, status, code=None, **over):
    cid = await world.new_conversation()
    res = await world.propose_again(cid, **over)
    assert res.status_code == status, res.text
    if code:
        assert res.json()["code"] == code
    assert await world.stored(cid) == []


async def test_a_slot_not_in_the_live_list(world):
    await refused(world, 409, "SLOT_UNAVAILABLE", startsAt="2026-12-11T12:30:00.000Z")
    await refused(world, 409, "SLOT_UNAVAILABLE", chargerIndex=1)


async def test_slots_for_another_date(build):
    world = build(reads=Api(booking_slots=AsyncMock(side_effect=lambda _c, q, *_: slots_for(q["stationId"], "2026-12-12"))))
    await refused(world, 409, "SLOT_UNAVAILABLE")


async def test_a_quote_for_another_charger(world):
    world.quote.return_value = quote(chargerId="EVS-d1-C2")
    await refused(world, 409, "SLOT_UNAVAILABLE")


@pytest.mark.parametrize("cars", [[], [{k: v for k, v in CAR.items() if k != "batteryKwh"}]])
async def test_a_car_that_cannot_be_used(build, cars):
    await refused(build(reads=Api(list_cars=AsyncMock(return_value=cars))), 404)


async def test_a_station_ev_spot_does_not_offer(world):
    await refused(world, 404, stationId=str(ObjectId()))


@pytest.mark.parametrize(
    ("error", "status"),
    [
        (EvSpotApiError(401, "UNAUTHENTICATED", "Please sign in."), 401),
        (EvSpotApiError(400, "VALIDATION", "Battery levels are not valid."), 400),
        (EvSpotUnavailableError("timeout"), 503),
    ],
)
async def test_ev_spots_refusals_and_outages_pass_through(world, error, status):
    world.quote.side_effect = error
    await refused(world, status)


async def test_a_closed_conversation_takes_no_proposals(world):
    cid = await world.new_conversation()
    await world.database.db["agent_conversations"].update_one({"_id": ObjectId(cid)}, {"$set": {"status": "closed"}})
    res = await world.propose_again(cid)
    assert (res.status_code, res.json()["code"]) == (409, "CONVERSATION_CLOSED")


async def test_waits_for_a_running_turn(world):
    cid = await world.new_conversation()
    assert await world.conversations_repo.acquire_turn_lock(DRIVER_ID, cid, "a-running-turn", datetime.now(UTC) + timedelta(seconds=60))
    res = await world.propose_again(cid)
    assert (res.status_code, res.json()["code"]) == (409, "CONVERSATION_BUSY") and await world.stored(cid) == []


async def test_many_proposals_at_once_leave_one_live(world):
    cid = await world.new_conversation()
    results = await asyncio.gather(*[world.propose_again(cid) for _ in range(10)])
    assert any(r.status_code == 201 for r in results)
    assert all(r.json()["code"] == "CONVERSATION_BUSY" for r in results if r.status_code != 201)
    assert await world.database.db["agent_pending_actions"].count_documents({"conversationId": ObjectId(cid), "live": True}) == 1


# ---------- supersede and immutability ----------


async def test_changed_params_supersede_and_leave_the_old_ones_alone(world):
    cid, first = await proposal(world)
    _, second = await proposal(world, cid, socTarget=90)
    assert second["paramsHash"] != first["paramsHash"] and second["id"] != first["id"]
    old, current = await world.stored(cid)
    assert (old["status"], old["paramsHash"], old["params"]["socTarget"], old.get("live")) == ("superseded", first["paramsHash"], 80, None)
    assert (current["status"], current["live"], current["params"]["socTarget"]) == ("proposed", True, 90)
    late = await world.actions.claim(DRIVER_ID, cid, str(old["_id"]), first["paramsHash"], "late", datetime.now(UTC), ACTION_CLAIM_LEASE_MS)
    assert late["kind"] == "not_claimable"


async def test_the_same_params_again_make_a_fresh_proposal(world):
    cid, a = await proposal(world)
    _, b = await proposal(world, cid)
    assert b["id"] != a["id"] and b["paramsHash"] == a["paramsHash"]
    assert await statuses(world, cid) == ["superseded", "proposed"]


async def test_a_failed_check_leaves_the_current_proposal(world):
    cid, a = await proposal(world)
    assert (await world.propose_again(cid, startsAt="2026-12-11T12:30:00.000Z")).status_code == 409
    assert [(str(x["_id"]), x["status"]) for x in await world.stored(cid)] == [(a["id"], "proposed")]


async def busy_action(world, state):
    cid, a = await proposal(world)
    await claim(world, a["id"], cid)
    if state == "outcome_unknown":
        await world.actions.finish(DRIVER_ID, a["id"], "approve-1", "outcome_unknown")
    return cid, a


@pytest.mark.parametrize("state", ["approving", "outcome_unknown"])
async def test_never_replaces_an_action_in_progress(world, state):
    cid, _ = await busy_action(world, state)
    reads = world.reads.list_cars.await_count
    res = await world.propose_again(cid, socTarget=90)
    assert (res.status_code, res.json()["code"]) == (409, "ACTION_IN_PROGRESS")
    assert world.reads.list_cars.await_count == reads and await statuses(world, cid) == [state]


async def test_past_its_deadline_it_cannot_be_claimed_and_a_new_one_can_be_made(world):
    cid, a = await proposal(world)
    after = datetime.fromisoformat(a["expiresAt"]) + timedelta(milliseconds=1)
    assert (await claim(world, a["id"], cid, "late", after))["kind"] == "not_claimable"
    await world.past_deadline(a["id"])
    assert (await world.propose_again(cid)).status_code == 201
    assert await statuses(world, cid) == ["expired", "proposed"]


# ---------- GET /conversations/:id with actions ----------


async def test_a_conversation_without_actions(world):
    cid = await world.new_conversation()
    data = (await world.get(cid)).json()["data"]
    assert (data["conversation"]["id"], data["messages"], data["actions"]) == (cid, [], [])


async def test_live_action_first_with_no_internals(world):
    cid, first = await proposal(world)
    _, second = await proposal(world, cid, socTarget=90)
    res = await world.get(cid)
    assert [(a["id"], a["status"]) for a in res.json()["data"]["actions"]] == [(second["id"], "proposed"), (first["id"], "superseded")]
    assert TOKEN not in res.text
    for key in ("claim", "history", "retainUntil", "driverId", "live", "display"):
        assert f'"{key}":' not in res.text


async def test_not_found_for_another_driver(world):
    cid, _ = await proposal(world)
    assert (await world.get(cid, OTHER_DRIVER_ID)).status_code == 404


async def test_a_read_expires_an_old_proposal(world):
    cid, a = await proposal(world)
    await world.past_deadline(a["id"])
    shown = await world.read(cid)
    assert (shown["id"], shown["status"]) == (a["id"], "expired")


async def test_a_lost_claim_reads_as_unknown(world):
    cid, a = await proposal(world)
    await claim(world, a["id"], cid, now=long_ago())
    world.reconciler.find_booking = AsyncMock(side_effect=EvSpotUnavailableError("network"))  # nothing can be learned yet
    shown = await world.read(cid)
    assert (shown["id"], shown["status"]) == (a["id"], "outcome_unknown") and "result" not in shown
    assert world.bookings.create_booking.await_count == 0


async def test_a_bookings_status_is_as_ev_spot_gave_it(world):
    cid, a = await proposal(world)
    await claim(world, a["id"], cid)
    await world.actions.finish(DRIVER_ID, a["id"], "approve-1", "succeeded", {"result": {"bookingId": "6661aa", "reference": "BKG-1", "bookingStatus": "pending"}})
    shown = await world.read(cid)
    assert shown["status"] == "succeeded"
    assert (shown["result"]["bookingId"], shown["result"]["reference"], shown["result"]["bookingStatus"]) == ("6661aa", "BKG-1", "pending")


# ---------- DELETE /conversations/:id with actions ----------


async def test_delete_cancels_the_proposal_and_removes_everything(world):
    cid, a = await proposal(world)
    assert (await world.delete(cid)).status_code == 204
    assert await conversations_left(world, cid) == 0 and await world.stored(cid) == []
    assert (await claim(world, a["id"], cid))["kind"] == "not_claimable"
    assert (await world.delete(cid)).status_code == 404


@pytest.mark.parametrize("state", ["approving", "outcome_unknown"])
async def test_delete_is_refused_while_an_action_is_in_progress(world, state):
    cid, a = await busy_action(world, state)
    res = await world.delete(cid)
    assert (res.status_code, res.json()["code"]) == (409, "ACTION_IN_PROGRESS")
    assert await conversations_left(world, cid) == 1 and await statuses(world, cid) == [state]
    if state == "approving":
        await world.actions.finish(DRIVER_ID, a["id"], "approve-1", "outcome_unknown")
    await world.actions.resolve_unknown(DRIVER_ID, a["id"], "succeeded", {"result": {"bookingId": "6661aa", "bookingStatus": "pending"}})
    assert (await world.delete(cid)).status_code == 204
    assert await world.stored(cid) == []


async def test_delete_treats_a_lost_claim_as_unknown(world):
    cid, a = await proposal(world)
    await claim(world, a["id"], cid, now=long_ago())
    assert (await world.delete(cid)).status_code == 409
    assert await statuses(world, cid) == ["outcome_unknown"]


async def test_another_driver_cannot_delete(world):
    cid, _ = await proposal(world)
    assert (await world.delete(cid, OTHER_DRIVER_ID)).status_code == 404
    assert await statuses(world, cid) == ["proposed"]


async def test_finished_actions_go_with_the_conversation(world):
    cid, _ = await proposal(world)
    await proposal(world, cid, socTarget=90)
    assert await statuses(world, cid) == ["superseded", "proposed"]
    assert (await world.delete(cid)).status_code == 204
    assert await world.stored(cid) == []


async def test_delete_racing_an_approval(world):
    for round_ in range(8):
        cid, a = await proposal(world)
        claimed, deleted = await asyncio.gather(claim(world, a["id"], cid, f"r{round_}"), world.delete(cid))
        if claimed["kind"] == "claimed":
            assert deleted.status_code == 409 and await conversations_left(world, cid) == 1
            assert await statuses(world, cid) == ["approving"]
            await world.actions.finish(DRIVER_ID, a["id"], f"r{round_}", "failed_before_create", {"failure": {"stage": "before_create", "code": "TEST"}})
        else:
            assert deleted.status_code == 204 and await conversations_left(world, cid) == 0
            assert not set(await statuses(world, cid)) & {"proposed", "approving"}


async def test_delete_racing_a_new_proposal(world):
    for _ in range(8):
        cid = await world.new_conversation()
        proposed, deleted = await asyncio.gather(world.propose_again(cid), world.delete(cid))
        assert proposed.status_code in (201, 404, 409) and deleted.status_code in (204, 409)
        if deleted.status_code == 204:
            assert await conversations_left(world, cid) == 0 and "proposed" not in await statuses(world, cid)


async def test_a_turn_moves_the_actions_retention_forward(build):
    world = build(llm=ScriptedLlm(says("Hello!")))
    cid, a = await proposal(world)
    await world.patch_row(a["id"], {"retainUntil": datetime.now(UTC) + timedelta(days=1)})
    assert (await say(world, cid, "hi")).status_code == 200
    assert (await world.row(a["id"]))["retainUntil"] > datetime.now(UTC) + timedelta(days=29)
