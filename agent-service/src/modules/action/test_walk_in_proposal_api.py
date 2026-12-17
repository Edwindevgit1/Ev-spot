"""
Walk-in proposals over HTTP (POST /conversations/:id/walk-in-proposals). A proposal reads EV Spot and never opens a
walk-in. Also what GET /conversations/:id shows of walk-in and booking actions.
"""

import asyncio
import json
import re
from datetime import UTC, datetime, timedelta

import pytest
from bson import ObjectId

from src.modules.action.rules.booking_params import parse_booking_params
from src.modules.action.rules.walk_in_params import parse_walk_in_params
from src.modules.evspot.errors import EvSpotApiError, EvSpotUnavailableError
from src.test.action_fixtures import build, database, evspot, world  # noqa: F401
from src.test.action_world import as_driver
from src.test.fakes import CAR, CAR_ID, S1, S2, S3, availability_for
from src.test.stub_server import DRIVER_ID, OTHER_DRIVER_ID, OWNER_ID

DATABASE = "evspot_agent_walkin_proposals_test"
BODY = {"stationId": S3, "selectedCarId": CAR_ID}
HASH = parse_walk_in_params({"stationId": S3, "carId": CAR_ID})[1]
BOOKING_HASH = parse_booking_params({"stationId": S1, "carId": CAR_ID, "chargerIndex": 0, "startsAt": "2026-12-11T09:30:00.000Z", "slotDate": "2026-12-11", "socCurrent": 20, "socTarget": 80})[1]


@pytest.fixture
def w(build):  # noqa: F811
    return build(walk_ins=True)


async def walk_in(w, c, body=None, user=DRIVER_ID):
    return await w.client.post(f"/conversations/{c}/walk-in-proposals", headers=as_driver(user), json=BODY if body is None else body)


async def made(w, station=S3, c=None):
    c = c or await w.new_conversation()
    res = await walk_in(w, c, {"stationId": station, "selectedCarId": CAR_ID})
    assert res.status_code == 201, res.text
    return c, res.json()["data"]["action"]


async def booking(w, c):
    res = await w.propose_again(c)
    assert res.status_code == 201, res.text
    return res.json()["data"]["action"]


def writes(w):
    return w.walk_ins.create_walk_in.await_count + w.bookings.create_booking.await_count


async def stored_as(w, c):
    return [(x["kind"], x["status"]) for x in await w.stored(c)]


async def listed(w, c):
    return (await w.get(c)).json()["data"]["actions"]


async def test_the_proposal_holds_the_station_and_car_with_every_figure_from_ev_spot(w):
    c = await w.new_conversation()
    res = await walk_in(w, c)
    assert (res.status_code, res.json()["message"]) == (201, "Walk-in request ready for review")
    a = res.json()["data"]["action"]
    assert (a["kind"], a["status"], a["paramsHash"]) == ("walk_in", "proposed", HASH)
    assert a["walkIn"] == {
        "stationId": S3,
        "stationName": "Fort Kochi Fast",
        "carId": CAR_ID,
        "carLabel": "Nexon · KL-07-AB-1",
        "carConnectorType": "CCS2",
        "tariffPaisePerKwh": 1800,
        "ownerReportedStatus": "available",
        "chargers": {"total": 2, "recordedFree": 2, "compatible": 2, "recordedFreeCompatible": 2},
        "compatibleChargers": [{"connectorType": "CCS2", "powerKw": p, "current": "DC", "recordedOccupancy": "free"} for p in (120, 60)],
        "checkedAt": "2026-12-10T05:00:00.000Z",
    }
    assert a["warnings"] == [] and "Nothing is charged now" in a["notice"] and "not a live reading" in a["availabilityNotice"]

    [doc] = await w.stored(c)
    assert (doc["kind"], doc["status"], doc["live"], doc["paramsHash"], doc["params"]) == ("walk_in", "proposed", True, HASH, {"stationId": S3, "carId": CAR_ID})
    assert (str(doc["driverId"]), str(doc["conversationId"])) == (DRIVER_ID, c)
    assert 299 <= (doc["expiresAt"] - doc["createdAt"]).total_seconds() <= 301
    assert datetime.fromisoformat(a["expiresAt"]) == doc["expiresAt"].replace(microsecond=doc["expiresAt"].microsecond // 1000 * 1000)
    assert doc.get("claim") is None and doc.get("result") is None and [h["status"] for h in doc["history"]] == ["proposed"]

    assert w.reads.list_cars.await_count == 1 and w.walk_ins.list_walk_ins.await_count == 1
    assert w.reads.charger_availability.await_count == 1
    assert w.reads.charger_availability.await_args.args[1:3] == ([S3], CAR_ID)
    assert writes(w) == 0 and w.quote.await_count + w.wallet.await_count + w.reads.booking_slots.await_count == 0

    text = res.text + json.dumps(doc, default=str)
    for word in ("chargerIndex", "chargerId", "startsAt", "slotDate", "socCurrent", "socTarget", "bookingFeePaise", "walletBalance", "estimatedCost", "amountPaise", "energyKwh"):
        assert word not in text, word


async def test_needs_a_signed_in_driver(w):
    c = await w.new_conversation()
    assert (await w.client.post(f"/conversations/{c}/walk-in-proposals", json=BODY)).status_code == 401
    assert (await walk_in(w, c, user=OWNER_ID)).status_code == 403
    assert await w.stored(c) == []


async def test_another_drivers_conversation_is_not_found(w):
    c = await w.new_conversation()
    assert (await walk_in(w, c, user=OTHER_DRIVER_ID)).status_code == 404
    assert w.reads.list_cars.await_count == 0 and await w.stored(c) == []
    assert (await walk_in(w, str(ObjectId()))).status_code == 404


async def test_a_closed_or_busy_conversation_takes_no_proposal(w):
    closed = await w.new_conversation()
    await w.database.db["agent_conversations"].update_one({"_id": ObjectId(closed)}, {"$set": {"status": "closed"}})
    res = await walk_in(w, closed)
    assert (res.status_code, res.json()["code"]) == (409, "CONVERSATION_CLOSED")
    busy = await w.new_conversation()
    assert await w.conversations_repo.acquire_turn_lock(DRIVER_ID, busy, "a-running-turn", datetime.now(UTC) + timedelta(minutes=1))
    res = await walk_in(w, busy)
    assert (res.status_code, res.json()["code"]) == (409, "CONVERSATION_BUSY") and await w.stored(busy) == []


@pytest.mark.parametrize(
    "body",
    [
        {**BODY, "driverId": DRIVER_ID},
        {**BODY, "userId": DRIVER_ID},
        {"stationId": S3, "carId": CAR_ID},
        {**BODY, "chargerIndex": 0},
        {**BODY, "startsAt": "2026-12-11T09:30:00.000Z", "slotDate": "2026-12-11"},
        {**BODY, "socCurrent": 20, "socTarget": 80},
        {**BODY, "tariffPaisePerKwh": 1, "bookingFeePaise": 0},
        {**BODY, "distanceKm": 0.1, "connectorType": "CCS2"},
        {**BODY, "ownerReportedStatus": "available"},
        {**BODY, "approved": True},
        {**BODY, "location": {"lat": 9.9, "lng": 76.2}},
        {"selectedCarId": CAR_ID},
        {"stationId": S3},
        {**BODY, "stationId": "Fort Kochi Fast"},
        {**BODY, "selectedCarId": "../cars"},
        {**BODY, "stationId": 5},
        {},
    ],
)
async def test_the_body_is_a_station_and_the_selected_car_only(w, body):
    c = await w.new_conversation()
    assert (await walk_in(w, c, body)).status_code == 400
    assert w.reads.list_cars.await_count == 0 and await w.stored(c) == []


async def test_ids_are_taken_in_lower_case(w):
    res = await walk_in(w, await w.new_conversation(), {"stationId": S3.upper(), "selectedCarId": CAR_ID.upper()})
    assert res.status_code == 201 and res.json()["data"]["action"]["paramsHash"] == HASH


# ---------- what EV Spot decides ----------


@pytest.mark.parametrize("cars", [[], [{**CAR, "id": "64b0000000000000000000c9"}], [{k: v for k, v in CAR.items() if k != "batteryKwh"}]])
async def test_a_car_that_cannot_be_used(w, cars):
    w.reads.list_cars.side_effect = lambda *_: cars
    c = await w.new_conversation()
    res = await walk_in(w, c)
    assert (res.status_code, res.json()["code"]) == (404, "NOT_FOUND") and "can't be used for a walk-in" in res.json()["message"]
    assert await w.stored(c) == []


async def test_a_station_ev_spot_does_not_offer(w):
    c = await w.new_conversation()

    async def nothing(_c, ids, *_):
        return {**availability_for([S3]), "stations": [], "unavailableStationIds": ids}

    w.reads.charger_availability.side_effect = nothing
    res = await walk_in(w, c, {"stationId": "64b0000000000000000000ff", "selectedCarId": CAR_ID})
    assert (res.status_code, res.json()["code"]) == (404, "NOT_FOUND") and "can't take walk-in requests" in res.json()["message"]
    assert await w.stored(c) == []


async def test_no_charger_that_fits_is_refused(w):
    async def no_fit(_c, ids, *_):
        charger = {"chargerIndex": 0, "chargerId": "X-C1", "connectorType": "Type 2", "current": "AC", "compatibleWithCar": False, "recordedOccupancy": "free"}
        station = {
            "stationId": ids[0],
            "name": "Slow Only",
            "tariffPaisePerKwh": 900,
            "ownerReportedStatus": "available",
            "chargers": [charger],
            "summary": {"chargers": 1, "recordedFree": 1, "compatible": 0, "recordedFreeCompatible": 0},
        }
        return {**availability_for([S3]), "stations": [station], "unavailableStationIds": []}

    w.reads.charger_availability.side_effect = no_fit
    c = await w.new_conversation()
    res = await walk_in(w, c)
    assert (res.status_code, res.json()["code"]) == (400, "VALIDATION") and "no charger that fits your car" in res.json()["message"]
    assert await w.stored(c) == []


async def test_a_walk_in_in_progress_refuses_and_a_finished_one_does_not(w):
    other = w.walk_ins.walk_in("k" * 20, S1)
    w.walk_ins.list_walk_ins.side_effect = lambda *_: [other]
    c = await w.new_conversation()
    res = await walk_in(w, c)
    assert (res.status_code, res.json()["code"]) == (409, "ALREADY_ACTIVE") and "walk-in in progress" in res.json()["message"]
    assert await w.stored(c) == []
    w.walk_ins.list_walk_ins.side_effect = lambda *_: [{**other, "active": False, "status": "completed"}]
    assert (await walk_in(w, await w.new_conversation())).status_code == 201


@pytest.mark.parametrize(
    ("read", "error", "status"),
    [
        ("list_cars", EvSpotApiError(401, "UNAUTHENTICATED", "Please sign in."), 401),
        ("charger_availability", EvSpotApiError(429, "RATE_LIMITED", "Too many requests."), 429),
        ("list_walk_ins", EvSpotUnavailableError("timeout"), 503),
    ],
)
async def test_ev_spots_refusals_and_outages_pass_through(w, read, error, status):
    owner = w.walk_ins if read == "list_walk_ins" else w.reads
    getattr(owner, read).side_effect = error
    c = await w.new_conversation()
    assert (await walk_in(w, c)).status_code == status and await w.stored(c) == []


# ---------- warnings ----------


async def test_a_busy_owner_is_a_warning(w):
    _, a = await made(w, S2)
    facts = a["walkIn"]
    assert (facts["ownerReportedStatus"], facts["stationName"]) == ("busy", "Kaloor Budget")
    assert facts["chargers"] == {"total": 2, "recordedFree": 2, "compatible": 1, "recordedFreeCompatible": 1}
    assert facts["compatibleChargers"] == [{"connectorType": "CCS2", "powerKw": 30, "current": "DC", "recordedOccupancy": "free"}]
    assert a["warnings"] == ["The owner reports this station as busy. You can still ask: the owner decides."]


async def test_no_free_charger_is_a_warning(w):
    _, a = await made(w, S1)
    assert a["walkIn"]["chargers"] == {"total": 1, "recordedFree": 0, "compatible": 1, "recordedFreeCompatible": 0}
    assert a["warnings"] == ["EV Spot has no free charger that fits your car recorded right now. You can still ask: the owner decides."]
    assert not re.search(r"verified (free|available)|guarantee|definitely", json.dumps(a), re.I)


async def test_both_warnings_together(w):
    async def both(_c, ids, *_):
        base = availability_for(ids)
        stations = [{**s, "ownerReportedStatus": "offline", "chargers": [{**ch, "recordedOccupancy": "in_use"} for ch in s["chargers"]]} for s in base["stations"]]
        return {**base, "stations": stations}

    w.reads.charger_availability.side_effect = both
    _, a = await made(w)
    assert len(a["warnings"]) == 2 and "reports this station as offline" in a["warnings"][0]


# ---------- one live action per conversation ----------


async def test_each_kind_supersedes_the_other(w):
    c = await w.new_conversation()
    await booking(w, c)
    await made(w, c=c)
    await booking(w, c)
    assert await stored_as(w, c) == [("booking", "superseded"), ("walk_in", "superseded"), ("booking", "proposed")]


async def test_a_new_walk_in_supersedes_the_previous_and_leaves_its_params(w):
    c, first = await made(w)
    _, second = await made(w, S2, c)
    _, third = await made(w, S2, c)
    assert second["id"] != first["id"] and second["paramsHash"] != first["paramsHash"]
    assert third["id"] != second["id"] and third["paramsHash"] == second["paramsHash"]
    docs = await w.stored(c)
    assert [d["status"] for d in docs] == ["superseded", "superseded", "proposed"]
    assert (docs[0]["params"], docs[0]["paramsHash"]) == ({"stationId": S3, "carId": CAR_ID}, first["paramsHash"])


async def test_a_proposal_that_cannot_be_made_leaves_the_current_one(w):
    c = await w.new_conversation()
    a = await booking(w, c)
    w.reads.list_cars.side_effect = lambda *_: []
    assert (await walk_in(w, c)).status_code == 404
    assert [(str(x["_id"]), x["status"]) for x in await w.stored(c)] == [(a["id"], "proposed")]


@pytest.mark.parametrize("state", ["approving", "outcome_unknown"])
@pytest.mark.parametrize("kind", ["booking", "walk_in"])
async def test_an_action_in_progress_is_never_replaced(w, kind, state):
    c = await w.new_conversation()
    a = await booking(w, c) if kind == "booking" else (await made(w, c=c))[1]
    await w.actions.claim(DRIVER_ID, c, a["id"], BOOKING_HASH if kind == "booking" else HASH, "r-held", datetime.now(UTC), 60_000)
    if state == "outcome_unknown":
        await w.actions.finish(DRIVER_ID, a["id"], "r-held", state, {"failure": {"stage": "after_unknown", "code": "TIMEOUT"}})
    w.reads.list_cars.reset_mock()
    w.walk_ins.list_walk_ins.reset_mock()
    res = await walk_in(w, c, {"stationId": S2, "selectedCarId": CAR_ID})
    assert (res.status_code, res.json()["code"]) == (409, "ACTION_IN_PROGRESS")
    assert w.reads.list_cars.await_count + w.walk_ins.list_walk_ins.await_count == 0
    assert await stored_as(w, c) == [(kind, state)]


async def test_a_lost_approval_is_not_replaced(w):
    c, a = await made(w)
    await w.actions.claim(DRIVER_ID, c, a["id"], HASH, "r-dead", datetime.now(UTC) - timedelta(minutes=2), 1000)
    res = await walk_in(w, c, {"stationId": S2, "selectedCarId": CAR_ID})
    assert (res.status_code, res.json()["code"]) == (409, "ACTION_IN_PROGRESS")
    assert await stored_as(w, c) == [("walk_in", "outcome_unknown")]


async def test_an_expired_proposal_makes_way(w):
    c, a = await made(w)
    await w.past_deadline(a["id"])
    await made(w, c=c)
    assert [x["status"] for x in await w.stored(c)] == ["expired", "proposed"]


async def test_many_proposals_at_once_leave_one_live(w):
    c = await w.new_conversation()
    results = await asyncio.gather(*[walk_in(w, c) if i % 2 else w.propose_again(c) for i in range(12)])
    assert any(r.status_code == 201 for r in results)
    assert all(r.json()["code"] == "CONVERSATION_BUSY" for r in results if r.status_code != 201)
    assert len([x for x in await w.stored(c) if x.get("live")]) == 1


# ---------- deletion and the limit ----------


async def test_racing_a_deletion_leaves_nothing_claimable(w):
    for _ in range(8):
        c = await w.new_conversation()
        proposed, deleted = await asyncio.gather(walk_in(w, c), w.delete(c))
        assert proposed.status_code in (201, 404, 409) and deleted.status_code in (204, 409)
        if deleted.status_code == 204:
            assert await w.database.db["agent_conversations"].count_documents({"_id": ObjectId(c)}) == 0
            assert not [x for x in await w.stored(c) if x["status"] == "proposed"]


async def test_deleted_while_ev_spot_is_read(w):
    c = await w.new_conversation()

    async def deleting(*_):
        await w.database.db["agent_conversations"].delete_one({"_id": ObjectId(c)})
        return [dict(CAR)]

    w.reads.list_cars.side_effect = deleting
    assert (await walk_in(w, c)).status_code == 404
    assert not [x for x in await w.stored(c) if x["status"] == "proposed"]


async def test_deleting_the_conversation_removes_the_proposal(w):
    c, a = await made(w)
    assert (await w.delete(c)).status_code == 204
    assert (await w.actions.claim(DRIVER_ID, c, a["id"], HASH, "r1", datetime.now(UTC), 60_000))["kind"] == "not_claimable"
    assert await w.stored(c) == []


async def test_both_kinds_share_one_limit_of_20_a_minute(build):  # noqa: F811
    w = build(walk_ins=True, rate_limits=True)
    c = await w.new_conversation()
    statuses = [(await (w.propose_again(c) if i % 2 else walk_in(w, c))).status_code for i in range(21)]
    assert statuses == [201] * 20 + [429]


# ---------- GET /conversations/:id ----------

INTERNAL = ("claim", "claimedAt", "leaseUntil", "history", "driverId", "conversationId", "retainUntil", "requestId", "live", "params", "display", "_id", "__v", "updatedAt")


async def test_a_read_returns_the_proposal_as_it_was_answered(w):
    c = await w.new_conversation()
    assert await listed(w, c) == []
    _, a = await made(w, c=c)
    res = await w.get(c)
    data = res.json()["data"]
    assert data["actions"] == [a] and data["conversation"]["id"] == c and isinstance(data["messages"], list)


async def test_a_booking_reads_as_before(w):
    c = await w.new_conversation()
    a = await booking(w, c)
    [read] = await listed(w, c)
    assert read == a and sorted(read) == ["booking", "createdAt", "expiresAt", "id", "kind", "notice", "paramsHash", "status", "wallet"]


async def test_history_and_the_live_action_newest_first(w):
    c = await w.new_conversation()
    b1 = await booking(w, c)
    await w.reject(c, b1["id"])
    _, w1 = await made(w, c=c)
    _, w2 = await made(w, S2, c)
    b2 = await booking(w, c)
    assert [(a["id"], a["kind"], a["status"]) for a in await listed(w, c)] == [
        (b2["id"], "booking", "proposed"),
        (w2["id"], "walk_in", "superseded"),
        (w1["id"], "walk_in", "superseded"),
        (b1["id"], "booking", "rejected"),
    ]


async def test_shows_at_most_the_five_latest(w):
    c = await w.new_conversation()
    ids = [(await booking(w, c) if i % 2 else (await made(w, c=c))[1])["id"] for i in range(7)]
    read = await listed(w, c)
    assert [a["id"] for a in read] == ids[2:][::-1]
    assert [a["kind"] for a in read] == ["walk_in", "booking", "walk_in", "booking", "walk_in"]


async def test_another_driver_sees_nothing(w):
    c, a = await made(w)
    denied = await w.get(c, OTHER_DRIVER_ID)
    assert (denied.status_code, denied.json()["code"]) == (404, "NOT_FOUND") and a["id"] not in denied.text and HASH not in denied.text
    theirs = await w.new_conversation(OTHER_DRIVER_ID)
    assert (await w.get(theirs, OTHER_DRIVER_ID)).json()["data"]["actions"] == []
    assert (await w.row(a["id"]))["status"] == "proposed"


async def test_past_its_deadline_it_reads_as_expired(w):
    c, a = await made(w)
    await w.past_deadline(a["id"])
    read = await w.read(c)
    assert (read["id"], read["kind"], read["status"]) == (a["id"], "walk_in", "expired")
    row = await w.row(a["id"])
    assert row["status"] == "expired" and row.get("live") is None
    await made(w, c=c)
    assert [x["status"] for x in await listed(w, c)] == ["proposed", "expired"]


async def test_nothing_internal_leaks(w):
    c = await w.new_conversation()
    b = await booking(w, c)
    await w.actions.claim(DRIVER_ID, c, b["id"], BOOKING_HASH, "r-secret-request-id", datetime.now(UTC), 60_000)
    await w.actions.finish(DRIVER_ID, b["id"], "r-secret-request-id", "outcome_unknown", {"failure": {"stage": "after_unknown", "code": "TIMEOUT"}})
    await w.actions.resolve_unknown(DRIVER_ID, b["id"], "failed_before_create", {"failure": {"stage": "after_unknown", "code": "NOT_CREATED"}})
    _, a = await made(w, c=c)
    await w.actions.claim(DRIVER_ID, c, a["id"], HASH, "r-secret-walkin-id", datetime.now(UTC) - timedelta(minutes=2), 1000)

    # A lost claim shows as unknown, and stays so while EV Spot cannot settle it.
    w.walk_ins.mode = "server_error"
    res = await w.get(c)
    read = res.json()["data"]["actions"]
    assert [(x["kind"], x["status"]) for x in read] == [("walk_in", "outcome_unknown"), ("booking", "failed_before_create")]
    for x in read:
        assert not set(INTERNAL) & set(x)
    assert sorted(read[0]) == ["availabilityNotice", "createdAt", "expiresAt", "id", "kind", "notice", "paramsHash", "status", "walkIn", "warnings"]
    assert sorted(read[0]["walkIn"]) == [
        "carConnectorType",
        "carId",
        "carLabel",
        "chargers",
        "checkedAt",
        "compatibleChargers",
        "ownerReportedStatus",
        "stationId",
        "stationName",
        "tariffPaisePerKwh",
    ]
    for secret in ("r-secret-request-id", "r-secret-walkin-id", "leaseUntil", "claimedAt", "retainUntil", "driverId", "conversationId", DRIVER_ID):
        assert secret not in res.text, secret
