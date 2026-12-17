"""
The pending-action core against a throwaway MongoDB: indexes, driver isolation, the atomic approval claim under
concurrency, expiry, lost claims, claim fencing, reconciliation, rejection, supersede and cancellation, and that no state
change outside the state machine is possible through the repository.
"""

import asyncio
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from bson import ObjectId

from src.modules.action.action_constants import ACTION_CLAIM_LEASE_MS, action_expiry
from src.modules.action.models.pending_action import MAX_ACTION_HISTORY
from src.modules.action.repositories.pending_action_repository import PendingActionRepository
from src.modules.action.rules.action_state import ACTION_STATUSES, is_terminal
from src.modules.action.rules.booking_params import parse_booking_params
from src.modules.action.rules.walk_in_params import parse_walk_in_params
from src.shared.config.env import parse_env
from src.test.action_fixtures import database  # noqa: F401

DATABASE = "evspot_agent_actions_test"
A, B = str(ObjectId()), str(ObjectId())
STATION, CAR = "665f1c2a9b1e4a0012345678", "664a0b1c2d3e4f5a6b7c8d9e"
PARAMS, HASH = parse_booking_params({"stationId": STATION, "carId": CAR, "chargerIndex": 1, "startsAt": "2026-12-11T04:30:00.000Z", "slotDate": "2026-12-11", "socCurrent": 20, "socTarget": 80})
WALK_IN, WALK_IN_HASH = parse_walk_in_params({"stationId": STATION, "carId": CAR})
BY_KIND = {"booking": (PARAMS, HASH), "walk_in": (WALK_IN, WALK_IN_HASH)}
WALK_IN_RESULT = {"walkInId": "64b0000000000000000000a1", "walkInStatus": "requested"}
BOOKING_RESULT = {"bookingId": "b-1", "reference": "BKG-1", "bookingStatus": "pending", "bookingFeePaise": 3000}
TERMINAL = [s for s in ACTION_STATUSES if is_terminal(s)]


def conv():
    return str(ObjectId())


def later(seconds):
    return datetime.now(UTC) + timedelta(seconds=seconds)


@pytest.fixture
def repo(database):  # noqa: F811
    return PendingActionRepository(database)


@pytest.fixture
def actions(database):  # noqa: F811
    return database.db["agent_pending_actions"]


class Store:
    def __init__(self, repo, actions):
        self.repo, self.actions = repo, actions

    def new(self, kind="booking", expires_at=None, **over):
        params, hashed = BY_KIND[kind]
        return {"kind": kind, "params": params, "paramsHash": hashed, "expiresAt": expires_at or action_expiry(datetime.now(UTC), 300), "retainUntil": later(30 * 86400), **over}

    async def create(self, c, kind="booking", driver=A, **over):
        return await self.repo.create(driver, c, self.new(kind, **over))

    async def propose(self, kind="booking", c=None, driver=A, **over):
        c = c or conv()
        r = await self.create(c, kind, driver, requestId="req-propose", **over)
        assert r["kind"] == "created"
        return {"id": str(r["action"]["_id"]), "c": c, "action": r["action"], "hash": r["action"]["paramsHash"]}

    async def claim(self, p, request_id="holder", kind=None, driver=A, hashed=None, now=None, c=None, lease=ACTION_CLAIM_LEASE_MS):
        return await self.repo.claim(driver, c or p["c"], p["id"], p["hash"] if hashed is None else hashed, request_id, now or datetime.now(UTC), lease, kind)

    async def row(self, p):
        return await self.actions.find_one({"_id": ObjectId(p["id"])})

    async def status(self, p):
        return (await self.row(p))["status"]

    async def force(self, p, status):
        await self.actions.update_one({"_id": ObjectId(p["id"])}, {"$set": {"status": status}, "$unset": {"live": 1}})

    async def count(self, **query):
        return await self.actions.count_documents(query)


@pytest.fixture
def store(repo, actions):
    return Store(repo, actions)


# ---------- indexes and creating ----------


async def test_indexes(actions):
    indexes = list((await actions.index_information()).values())
    live = next(i for i in indexes if i["key"] == [("conversationId", 1)])
    assert live["unique"] is True and live["partialFilterExpression"] == {"live": True}
    assert any([k for k, _ in i["key"]] == ["driverId", "conversationId", "createdAt"] and i["key"][2][1] == -1 for i in indexes)
    assert next(i for i in indexes if i["key"] == [("retainUntil", 1)])["expireAfterSeconds"] == 0
    assert not [i for i in indexes if "expiresAt" in dict(i["key"])]  # never a TTL on the approval deadline


async def test_a_proposal_is_live_with_its_params_and_first_history_entry(store):
    p = await store.propose()
    a = p["action"]
    assert (a["status"], a["live"], a["kind"], a["paramsHash"], a["params"]) == ("proposed", True, "booking", HASH, PARAMS)
    assert [h["status"] for h in a["history"]] == ["proposed"]


async def test_without_a_kind_it_is_a_booking(store):
    action = store.new()
    del action["kind"]
    assert (await store.repo.create(A, conv(), action))["action"]["kind"] == "booking"


async def test_a_walk_in_is_stored_with_its_station_and_car_only(store):
    row = await store.row(await store.propose("walk_in"))
    assert (row["kind"], row["status"], row["live"], row["paramsHash"]) == ("walk_in", "proposed", True, WALK_IN_HASH)
    assert row["params"] == {"stationId": STATION, "carId": CAR} and len(row["history"]) == 1
    assert 290 < (row["expiresAt"] - datetime.now(UTC)).total_seconds() <= 300


def test_the_proposal_deadline_is_300_seconds():
    assert parse_env({"NODE_ENV": "test"}).ACTION_TTL_SECONDS == 300
    assert action_expiry(datetime(2026, 12, 11, 10, tzinfo=UTC), 300) == datetime(2026, 12, 11, 10, 5, tzinfo=UTC)


async def test_an_action_of_an_earlier_build_still_claims_and_finishes(store):
    _id, c, now = ObjectId(), ObjectId(), datetime.now(UTC)
    await store.actions.insert_one(
        {
            "_id": _id,
            "driverId": ObjectId(A),
            "conversationId": c,
            "kind": "booking",
            "status": "proposed",
            "live": True,
            "params": PARAMS,
            "paramsHash": HASH,
            "expiresAt": later(300),
            "retainUntil": later(86400),
            "history": [{"status": "proposed", "at": now}],
            "createdAt": now,
            "updatedAt": now,
        }
    )
    claimed = await store.repo.claim(A, str(c), str(_id), HASH, "r1", now, ACTION_CLAIM_LEASE_MS, "booking")
    assert claimed["kind"] == "claimed"
    done = await store.repo.finish(A, str(_id), "r1", "succeeded", {"result": BOOKING_RESULT})
    assert (done["status"], done["result"]["bookingId"]) == ("succeeded", "b-1")


@pytest.mark.parametrize("kind", ["booking", "walk_in"])
async def test_one_live_action_per_conversation_however_many_arrive(store, kind):
    c = conv()
    results = await asyncio.gather(*[store.create(c, kind) for _ in range(10)])
    assert [r["kind"] for r in results].count("created") == 1 and [r["kind"] for r in results].count("live_exists") == 9
    assert await store.count(conversationId=ObjectId(c)) == 1


async def test_many_proposals_of_both_kinds_create_one(store):
    c = conv()
    results = await asyncio.gather(*[store.create(c, "walk_in" if i % 2 else "booking") for i in range(20)])
    assert [r["kind"] for r in results].count("created") == 1 and await store.count(conversationId=ObjectId(c)) == 1


@pytest.mark.parametrize(("first", "second"), [("booking", "walk_in"), ("walk_in", "booking"), ("walk_in", "walk_in")])
async def test_the_second_is_refused_while_the_first_is_live(store, first, second):
    p = await store.propose(first)
    assert (await store.create(p["c"], second))["kind"] == "live_exists"


async def test_conversations_are_independent_and_a_finished_action_frees_the_slot(store):
    w = await store.propose("walk_in")
    await store.propose("booking")
    await store.propose("walk_in")
    assert await store.count(live=True) == 3
    await store.repo.reject(A, w["c"], w["id"])
    assert (await store.create(w["c"], "booking"))["kind"] == "created"


# ---------- strict params, results and displays ----------


@pytest.mark.parametrize(
    "over",
    [
        {"kind": "walk_in", "params": {**WALK_IN, "chargerIndex": 0}},
        {"kind": "walk_in", "params": {**WALK_IN, "socCurrent": 20, "socTarget": 80, "startsAt": PARAMS["startsAt"], "slotDate": "2026-12-11"}},
        {"kind": "walk_in", "params": {"stationId": STATION}},
        {"kind": "walk_in", "paramsHash": HASH},
        {"kind": "walk_in", "params": {"stationId": STATION.upper(), "carId": CAR}},
        {"kind": "walk_in", "paramsHash": "b" * 64},
        {"params": WALK_IN, "paramsHash": WALK_IN_HASH},
        {"params": {k: v for k, v in PARAMS.items() if k != "slotDate"}},
        {"params": {**PARAMS, "socTarget": 10}},
        {"paramsHash": "a" * 64},
        {"kind": "payment"},
    ],
)
async def test_invalid_params_are_never_stored(store, over):
    action = {**store.new("walk_in" if over.get("kind") == "walk_in" else "booking"), **over}
    with pytest.raises(ValueError):
        await store.repo.create(A, conv(), action)
    assert await store.count() == 0


DISPLAY: dict[str, Any] = {
    "stationName": "Fort Kochi Fast",
    "stationCode": "EVS-d3",
    "carLabel": "Nexon · KL-07-AB-1",
    "carConnectorType": "CCS2",
    "tariffPaisePerKwh": 1800,
    "ownerReportedStatus": "available",
    "chargers": {"total": 2, "recordedFree": 2, "compatible": 2, "recordedFreeCompatible": 2},
    "compatibleChargers": [{"connectorType": "CCS2", "powerKw": 120, "current": "DC", "recordedOccupancy": "free"}],
    "checkedAt": datetime(2026, 12, 10, 5, tzinfo=UTC),
}
CHARGER = {"connectorType": "CCS2", "current": "DC", "recordedOccupancy": "free"}


async def test_a_walk_in_display_is_stored_and_read_back(store):
    p = await store.propose("walk_in", display=DISPLAY)
    assert (await store.row(p))["display"] == DISPLAY


@pytest.mark.parametrize(
    "display",
    [
        {**DISPLAY, "bookingFeePaise": 3000},
        {**DISPLAY, "walletBalancePaise": 12000},
        {**DISPLAY, "chargerId": "EVS-d3-C1"},
        {**DISPLAY, "energyKwh": 24, "estimatedCostPaise": 43200},
        {**DISPLAY, "endsAt": datetime(2026, 12, 10, tzinfo=UTC)},
        {**DISPLAY, "ownerReportedStatus": "free"},
        {**DISPLAY, "tariffPaisePerKwh": -1},
        {k: v for k, v in DISPLAY.items() if k != "stationName"},
        {k: v for k, v in DISPLAY.items() if k != "checkedAt"},
        {**DISPLAY, "compatibleChargers": [{**CHARGER, "chargerIndex": 0}]},
        {**DISPLAY, "compatibleChargers": [{**CHARGER, "chargerId": "EVS-d3-C1"}]},
        {**DISPLAY, "somethingElse": 1},
        {**DISPLAY, "chargers": {**DISPLAY["chargers"], "selected": 0}},
    ],
)
async def test_a_walk_in_display_with_anything_else_is_refused(store, display):
    with pytest.raises(ValueError):
        await store.create(conv(), "walk_in", display=display)
    assert await store.count() == 0


async def test_a_bookings_display_is_stored_as_given(store):
    display = {"stationName": "Marine Drive Hub", "chargerId": "EVS-d1-C1", "bookingFeePaise": 3000, "walletBalancePaise": 12000}
    assert (await store.row(await store.propose(display=display)))["display"] == display


# ---------- driver isolation ----------


@pytest.mark.parametrize("kind", ["booking", "walk_in"])
async def test_another_drivers_action_is_absent_to_every_method(store, kind):
    repo, p = store.repo, await store.propose(kind)
    assert await repo.find_owned(B, p["id"]) is None and await repo.find_live(B, p["c"]) is None
    assert await repo.list_for_conversation(B, p["c"], 10) == []
    assert await store.claim(p, "r", driver=B) == {"kind": "not_claimable", "action": None}
    assert await repo.reject(B, p["c"], p["id"]) is None
    assert await repo.supersede_proposed(B, p["c"]) == 0 and await repo.expire_due(B, p["c"], later(3600)) == 0
    assert await repo.cancel_for_conversation(B, p["c"]) == {"cancelled": 0, "blocked": False}
    await store.claim(p)
    assert await repo.finish(B, p["id"], "holder", "succeeded", {"result": BOOKING_RESULT if kind == "booking" else WALK_IN_RESULT}) is None
    assert await repo.release_claim(B, p["id"], "holder") is None and await repo.recover_lost_claims(B, p["c"], later(3600)) == 0
    row = await store.row(p)
    assert (row["status"], row["claim"]["requestId"]) == ("approving", "holder")


async def test_a_malformed_id_is_not_found(store):
    assert await store.repo.find_owned(A, "not-an-id") is None
    assert await store.repo.claim(A, conv(), "not-an-id", HASH, "r", datetime.now(UTC), 1000) == {"kind": "not_claimable", "action": None}


# ---------- the approval claim ----------


@pytest.mark.parametrize("kind", ["booking", "walk_in"])
async def test_20_parallel_approvals_claim_once(store, kind):
    p = await store.propose(kind)
    results = await asyncio.gather(*[store.claim(p, f"req-{i}") for i in range(20)])
    winners = [r for r in results if r["kind"] == "claimed"]
    assert len(winners) == 1 and all(r["action"]["status"] == "approving" for r in results if r["kind"] == "not_claimable")
    row = await store.row(p)
    assert row["claim"]["requestId"] == winners[0]["action"]["claim"]["requestId"]
    assert [h["status"] for h in row["history"]].count("approving") == 1


@pytest.mark.parametrize("kind", ["booking", "walk_in"])
async def test_only_the_exact_hash_conversation_and_driver(store, kind):
    p = await store.propose(kind)
    other_hash = BY_KIND["walk_in" if kind == "booking" else "booking"][1]
    for over in ({"hashed": "c" * 64}, {"hashed": ""}, {"hashed": other_hash}, {"c": conv()}, {"driver": B}):
        assert (await store.claim(p, "r", **over))["kind"] == "not_claimable", over
    assert await store.status(p) == "proposed"
    assert (await store.claim(p, "r"))["kind"] == "claimed"


async def test_never_once_the_deadline_has_passed(store):
    p = await store.propose(expires_at=later(-0.001))
    assert (await store.claim(p))["kind"] == "not_claimable" and await store.status(p) == "proposed"
    q = await store.propose(expires_at=later(60))
    expires = (await store.row(q))["expiresAt"]
    assert (await store.claim(q, now=expires - timedelta(milliseconds=1)))["kind"] == "claimed"


# ---------- expiry ----------


@pytest.mark.parametrize("kind", ["booking", "walk_in"])
async def test_expires_only_this_conversations_due_proposals(store, kind):
    due = await store.propose(kind, expires_at=later(-1))
    other = await store.propose(kind, expires_at=later(-1))
    fresh = await store.propose(kind, expires_at=later(300))
    assert await store.repo.expire_due(A, due["c"]) == 1 and await store.repo.expire_due(A, fresh["c"]) == 0
    row = await store.row(due)
    assert (row["status"], row.get("live")) == ("expired", None) and await store.status(other) == "proposed"
    assert (await store.claim(due))["kind"] == "not_claimable"
    assert await store.repo.reject(A, due["c"], due["id"]) is None
    assert (await store.create(due["c"], "booking"))["kind"] == "created"


async def test_never_expires_one_being_approved(store):
    p = await store.propose(expires_at=later(5))
    await store.claim(p)
    assert await store.repo.expire_due(A, p["c"], later(60)) == 0 and await store.status(p) == "approving"


# ---------- finishing an approval ----------


@pytest.mark.parametrize("to", ["succeeded", "stale", "failed_before_create", "outcome_unknown"])
async def test_the_holder_can_finish_once(store, to):
    p = await store.propose()
    await store.claim(p)
    outcome = {"result": {"bookingId": "6661aa", "bookingStatus": "pending"}} if to == "succeeded" else {"failure": {"stage": "before_create", "code": "SLOT_TAKEN"}}
    done = await store.repo.finish(A, p["id"], "holder", to, outcome)
    assert done["status"] == to and done.get("live") == (True if to == "outcome_unknown" else None)
    assert await store.repo.finish(A, p["id"], "holder", to, outcome) is None


async def test_nobody_but_the_holder_can_finish(store):
    p = await store.propose()
    outcome = {"result": {"bookingId": "x"}}
    assert await store.repo.finish(A, p["id"], "anyone", "succeeded", outcome) is None  # never claimed
    assert await store.status(p) == "proposed"
    await store.claim(p)
    assert await store.repo.finish(A, p["id"], "someone-else", "succeeded", outcome) is None
    assert await store.status(p) == "approving"


@pytest.mark.parametrize("kind", ["booking", "walk_in"])
async def test_a_401_gives_the_claim_back_to_its_holder(store, kind):
    p = await store.propose(kind)
    await store.claim(p)
    assert await store.repo.release_claim(A, p["id"], "other") is None
    back = await store.repo.release_claim(A, p["id"], "holder")
    assert (back["status"], back["live"], back.get("claim")) == ("proposed", True, None)
    assert await store.repo.finish(A, p["id"], "holder", "failed_before_create") is None  # the old holder is done
    assert (await store.claim(p, "second"))["kind"] == "claimed"


# ---------- a lost claim and reconciliation ----------


async def test_a_lapsed_lease_makes_it_unknown_and_the_late_holder_cannot_overwrite(store):
    p = await store.propose()
    claimed_at = datetime.now(UTC).replace(microsecond=0)
    await store.claim(p, now=claimed_at)
    lease = timedelta(milliseconds=ACTION_CLAIM_LEASE_MS)
    assert await store.repo.recover_lost_claims(A, p["c"], claimed_at + lease - timedelta(milliseconds=1)) == 0
    assert await store.repo.recover_lost_claims(A, p["c"], claimed_at + lease) == 1
    row = await store.row(p)
    assert (row["status"], row["live"]) == ("outcome_unknown", True)
    assert await store.repo.finish(A, p["id"], "holder", "failed_before_create", {"failure": {"stage": "before_create", "code": "SLOT_TAKEN"}}) is None
    assert await store.repo.release_claim(A, p["id"], "holder") is None
    assert await store.repo.supersede_proposed(A, p["c"]) == 0 and await store.status(p) == "outcome_unknown"


@pytest.mark.parametrize("kind", ["booking", "walk_in"])
async def test_an_unknown_outcome_is_resolved_exactly_once(store, kind):
    p = await store.propose(kind)
    await store.claim(p)
    await store.repo.finish(A, p["id"], "holder", "outcome_unknown", {"failure": {"stage": "after_unknown", "code": "TIMEOUT"}})
    result = BOOKING_RESULT if kind == "booking" else WALK_IN_RESULT

    def resolve(i):
        if i % 2:
            return store.repo.resolve_unknown(A, p["id"], "succeeded", {"result": result})
        return store.repo.resolve_unknown(A, p["id"], "failed_before_create", {"failure": {"stage": "after_unknown", "code": "NOT_FOUND"}})

    assert len([r for r in await asyncio.gather(*[resolve(i) for i in range(10)]) if r]) == 1
    row = await store.row(p)
    assert row["status"] in ("succeeded", "failed_before_create") and row.get("live") is None
    assert [h["status"] for h in row["history"]].count(row["status"]) == 1


async def test_only_an_unknown_outcome_can_be_reconciled(store):
    p = await store.propose()
    outcome = {"result": {"bookingId": "x"}}
    assert await store.repo.resolve_unknown(A, p["id"], "succeeded", outcome) is None
    await store.claim(p)
    assert await store.repo.resolve_unknown(A, p["id"], "succeeded", outcome) is None
    assert await store.status(p) == "approving"


# ---------- rejection, supersede and deletion ----------


@pytest.mark.parametrize("kind", ["booking", "walk_in"])
async def test_rejects_repeatably(store, kind):
    p = await store.propose(kind)
    assert (await store.repo.reject(A, p["c"], p["id"]))["status"] == "rejected"
    assert (await store.repo.reject(A, p["c"], p["id"]))["status"] == "rejected"
    row = await store.row(p)
    assert [h["status"] for h in row["history"]] == ["proposed", "rejected"] and row.get("live") is None
    assert (await store.claim(p))["kind"] == "not_claimable"


async def test_cannot_reject_one_being_approved(store):
    p = await store.propose()
    await store.claim(p)
    assert await store.repo.reject(A, p["c"], p["id"]) is None and await store.status(p) == "approving"


async def test_reject_racing_approve_one_wins(store):
    for _ in range(10):
        p = await store.propose()
        rejected, *claims = await asyncio.gather(store.repo.reject(A, p["c"], p["id"]), *[store.claim(p, f"r{i}") for i in range(5)])
        claimed = [c for c in claims if c["kind"] == "claimed"]
        if await store.status(p) == "rejected":
            assert claimed == [] and rejected is not None
        else:
            assert await store.status(p) == "approving" and len(claimed) == 1 and rejected is None


@pytest.mark.parametrize(("current", "incoming"), [("booking", "walk_in"), ("walk_in", "booking")])
async def test_one_kind_supersedes_the_others_proposal(store, current, incoming):
    p = await store.propose(current)
    assert await store.repo.supersede_proposed(A, p["c"]) == 1
    assert (await store.create(p["c"], incoming))["kind"] == "created"
    row = await store.row(p)
    assert (row["status"], row.get("live")) == ("superseded", None)
    live = await store.repo.find_live(A, p["c"])
    assert (live["kind"], live["status"]) == (incoming, "proposed")
    assert [(a["kind"], a["status"]) for a in await store.repo.list_for_conversation(A, p["c"], 10)] == [(incoming, "proposed"), (current, "superseded")]
    assert (await store.claim(p))["kind"] == "not_claimable" and await store.repo.reject(A, p["c"], p["id"]) is None


@pytest.mark.parametrize("state", ["approving", "outcome_unknown"])
@pytest.mark.parametrize(("current", "incoming"), [("booking", "walk_in"), ("walk_in", "booking"), ("walk_in", "walk_in"), ("booking", "booking")])
async def test_an_action_in_progress_is_never_superseded(store, current, incoming, state):
    p = await store.propose(current)
    await store.claim(p)
    if state == "outcome_unknown":
        await store.repo.finish(A, p["id"], "holder", state, {"failure": {"stage": "after_unknown", "code": "TIMEOUT"}})
    assert await store.repo.supersede_proposed(A, p["c"]) == 0
    assert (await store.create(p["c"], incoming))["kind"] == "live_exists"
    assert await store.status(p) == state


@pytest.mark.parametrize("kind", ["booking", "walk_in"])
async def test_deletion_cancels_a_proposal(store, kind):
    p = await store.propose(kind)
    assert await store.repo.cancel_for_conversation(A, p["c"]) == {"cancelled": 1, "blocked": False}
    assert (await store.row(p)).get("live") is None and await store.status(p) == "cancelled"
    assert (await store.claim(p))["kind"] == "not_claimable"


@pytest.mark.parametrize("kind", ["booking", "walk_in"])
@pytest.mark.parametrize("state", ["approving", "outcome_unknown"])
async def test_deletion_is_blocked_and_the_record_kept(store, kind, state):
    p = await store.propose(kind)
    await store.claim(p)
    if state == "outcome_unknown":
        await store.repo.finish(A, p["id"], "holder", state)
    assert await store.repo.cancel_for_conversation(A, p["c"]) == {"cancelled": 0, "blocked": True}
    assert await store.repo.delete_for_conversation(A, p["c"]) == 0 and await store.status(p) == state


async def test_deleting_removes_finished_actions_and_keeps_what_may_exist(store):
    w = await store.propose("walk_in")
    await store.repo.reject(A, w["c"], w["id"])
    b = await store.propose("booking", w["c"])
    await store.claim(b)
    assert await store.repo.delete_for_conversation(A, w["c"]) == 1
    assert await store.row(w) is None and await store.status(b) == "approving"


async def test_deletion_racing_an_approval(store):
    for _ in range(10):
        p = await store.propose()
        claimed, cancelled = await asyncio.gather(store.claim(p), store.repo.cancel_for_conversation(A, p["c"]))
        if claimed["kind"] == "claimed":
            assert await store.status(p) == "approving" and cancelled["blocked"]
        else:
            assert await store.status(p) == "cancelled" and cancelled == {"cancelled": 1, "blocked": False}


# ---------- terminal states, history, and each kind's executor ----------


@pytest.mark.parametrize("kind", ["booking", "walk_in"])
@pytest.mark.parametrize("status", TERMINAL)
async def test_no_method_moves_a_terminal_state(store, kind, status):
    repo, p = store.repo, await store.propose(kind)
    await store.force(p, status)
    before = await store.row(p)
    await store.claim(p)
    await repo.reject(A, p["c"], p["id"])
    await repo.finish(A, p["id"], "holder", "succeeded")
    await repo.release_claim(A, p["id"], "holder")
    await repo.resolve_unknown(A, p["id"], "succeeded")
    await repo.expire_due(A, p["c"], later(3600))
    await repo.recover_lost_claims(A, p["c"], later(3600))
    await repo.supersede_proposed(A, p["c"])
    await repo.cancel_for_conversation(A, p["c"])
    after = await store.row(p)
    assert (after["status"], after["history"]) == (status, before["history"])


async def test_history_is_bounded(store):
    p = await store.propose()
    for i in range(MAX_ACTION_HISTORY + 5):
        await store.claim(p, f"r{i}")
        await store.repo.release_claim(A, p["id"], f"r{i}")
    row = await store.row(p)
    assert len(row["history"]) == MAX_ACTION_HISTORY and row["status"] == "proposed"
    assert (row["history"][-1]["status"], row["history"][-1]["requestId"]) == ("proposed", f"r{MAX_ACTION_HISTORY + 4}")


async def test_each_executor_reaches_only_its_own_kind(store):
    w, b = await store.propose("walk_in"), await store.propose("booking")
    assert await store.claim(w, "r1", "booking") == {"kind": "not_claimable", "action": None}
    assert await store.claim(b, "r1", "walk_in") == {"kind": "not_claimable", "action": None}
    assert (await store.row(w)).get("claim") is None
    assert await store.repo.reject(A, w["c"], w["id"], None, "booking") is None and await store.status(w) == "proposed"
    assert (await store.claim(w, "r2", "walk_in"))["kind"] == "claimed" and (await store.claim(b, "r2", "booking"))["kind"] == "claimed"


async def test_a_result_only_finishes_its_own_kind(store):
    w, b = await store.propose("walk_in"), await store.propose("booking")
    await store.claim(w, "r1")
    await store.claim(b, "r1")
    assert await store.repo.finish(A, w["id"], "r1", "succeeded", {"result": BOOKING_RESULT}) is None
    assert await store.repo.finish(A, b["id"], "r1", "succeeded", {"result": WALK_IN_RESULT}) is None
    assert await store.status(w) == await store.status(b) == "approving" and (await store.row(w)).get("result") is None
    assert (await store.repo.finish(A, w["id"], "r1", "succeeded", {"result": WALK_IN_RESULT}))["kind"] == "walk_in"
    assert (await store.repo.finish(A, b["id"], "r1", "succeeded", {"result": BOOKING_RESULT}))["kind"] == "booking"


@pytest.mark.parametrize(
    "result",
    [{"walkInId": "not-an-id", "walkInStatus": "requested"}, {**WALK_IN_RESULT, "bookingFeePaise": 3000}, {"reference": "x"}],
)
async def test_a_malformed_result_is_refused_before_anything_is_written(store, result):
    w = await store.propose("walk_in")
    await store.claim(w, "r1")
    with pytest.raises(ValueError):
        await store.repo.finish(A, w["id"], "r1", "succeeded", {"result": result})
    assert await store.status(w) == "approving"


async def test_a_failure_fits_either_kind(store):
    w = await store.propose("walk_in")
    await store.claim(w)
    done = await store.repo.finish(A, w["id"], "holder", "failed_before_create", {"failure": {"stage": "before_create", "code": "ALREADY_ACTIVE", "message": "Already."}})
    assert (done["status"], done["failure"]["code"]) == ("failed_before_create", "ALREADY_ACTIVE")
