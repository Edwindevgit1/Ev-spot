"""
Approving and rejecting walk-in proposals over HTTP, and settling an unknown outcome. EV Spot's walk-in write behaves like
the server's (the same driver and key return the same walk-in) and can fail in every way a network call can.
"""

import asyncio
import hashlib
import json
from datetime import UTC, datetime, timedelta

import pytest

from src.modules.action.rules.walk_in_params import parse_walk_in_params
from src.modules.action.rules.walk_in_request_key import WALK_IN_REQUEST_KEY_PATTERN, walk_in_request_key
from src.modules.evspot.errors import EvSpotUnavailableError
from src.test.action_fixtures import build, database, evspot, world  # noqa: F401
from src.test.action_world import as_driver
from src.test.fakes import CAR_ID, S1, S3, avail_of, availability_for
from src.test.stub_server import DRIVER_ID, OTHER_DRIVER_ID

DATABASE = "evspot_agent_walkin_approval_test"
HASH = parse_walk_in_params({"stationId": S3, "carId": CAR_ID})[1]


@pytest.fixture
def w(build):  # noqa: F811
    return build(walk_ins=True)


async def propose(w, c):
    res = await w.propose_walk_in(c, S3)
    assert res.status_code == 201, res.text
    return res.json()["data"]["action"]


async def made(w):
    c = await w.new_conversation()
    return c, await propose(w, c)


async def approve(w, c, action_id, body=None, user=DRIVER_ID):
    return await w.walk_in_decision("approve", c, action_id, body or {"paramsHash": HASH}, user)


async def reject(w, c, action_id, user=DRIVER_ID):
    return await w.walk_in_decision("reject", c, action_id, {}, user)


async def outcome(w, c, action_id):
    res = await approve(w, c, action_id)
    assert res.status_code == 200, res.text
    return res.json()["data"]["action"]


async def key_of(w, action_id):
    return walk_in_request_key(await w.row(action_id))


def sent(w):
    return [c.args[1] for c in w.walk_ins.create_walk_in.await_args_list]


def posts(w):
    return w.walk_ins.create_walk_in.await_count


def no_booking(w):
    mocks = [w.bookings.create_booking, w.quote, w.wallet, w.bookings.list_bookings, w.bookings.close_booking_request]
    assert sum(m.await_count for m in mocks) == 0


async def unknown(w, mode="timeout_before_create"):
    """A proposal whose approval's answer was lost."""
    c, a = await made(w)
    w.walk_ins.mode = mode
    assert (await outcome(w, c, a["id"]))["status"] == "outcome_unknown"
    return c, a


# ---------- approving ----------


async def test_opens_exactly_one_walk_in_with_the_stored_station_car_and_key(w):
    c, a = await made(w)
    out = await outcome(w, c, a["id"])
    assert sent(w) == [{"stationId": S3, "carId": CAR_ID, "clientRequestId": await key_of(w, a["id"])}]
    assert (out["id"], out["kind"], out["status"], out["result"]["walkInStatus"]) == (a["id"], "walk_in", "succeeded", "requested")
    assert out["result"]["walkInId"] == next(iter(w.walk_ins.created.values()))["id"]
    assert "still has to accept it" in out["result"]["message"] and "charging has started" not in out["result"]["message"].lower()
    assert (await w.row(a["id"]))["status"] == "succeeded"
    no_booking(w)


async def test_the_answer_never_carries_internals(w):
    c, a = await made(w)
    key = await key_of(w, a["id"])
    res = await approve(w, c, a["id"])
    text = res.text + (await w.get(c)).text
    for secret in (key, "clientRequestId", "claim", "leaseUntil", "history", "driverId"):
        assert secret not in text, secret


async def test_reports_ev_spots_own_id_and_status(w):
    c, a = await made(w)
    w.walk_ins.create_walk_in.side_effect = lambda _c, req, *_: {"walkIn": w.walk_ins.walk_in(req["clientRequestId"], S3, id="b" * 24, status="accepted"), "replayed": False}
    result = (await outcome(w, c, a["id"]))["result"]
    assert (result["walkInId"], result["walkInStatus"]) == ("b" * 24, "accepted")


async def test_repeating_a_success_replays_and_sends_nothing(w):
    c, a = await made(w)
    first = (await approve(w, c, a["id"])).json()["data"]
    again = (await approve(w, c, a["id"])).json()["data"]
    assert again["replayed"] is True and again["action"]["result"] == first["action"]["result"] and posts(w) == 1


@pytest.mark.parametrize("tries", [2, 6])
async def test_simultaneous_approvals_send_once(w, tries):
    c, a = await made(w)
    w.walk_ins.mode = "slow"
    results = await asyncio.gather(*[approve(w, c, a["id"]) for _ in range(tries)])
    assert [r.status_code for r in results] == [200] * tries and posts(w) == 1 and len(w.walk_ins.created) == 1
    assert sum(bool(r.json()["data"].get("inProgress")) for r in results) == tries - 1
    assert (await w.row(a["id"]))["status"] == "succeeded"


async def test_a_wrong_hash_changes_nothing(w):
    c, a = await made(w)
    res = await approve(w, c, a["id"], {"paramsHash": "0" * 64})
    assert (res.status_code, res.json()["code"]) == (409, "ACTION_CHANGED") and posts(w) == 0
    row = await w.row(a["id"])
    assert (row["status"], row["live"]) == ("proposed", True)


async def test_another_driver_or_conversation_gets_404(w):
    c, a = await made(w)
    for res in (await approve(w, c, a["id"], user=OTHER_DRIVER_ID), await approve(w, await w.new_conversation(), a["id"])):
        assert (res.status_code, res.json()["code"]) == (404, "NOT_FOUND")
    assert posts(w) == 0 and (await w.row(a["id"]))["status"] == "proposed"


async def test_a_booking_action_is_not_found_on_the_walk_in_routes(w):
    c, b = await w.proposed()
    for res in (await approve(w, c, b["id"], {"paramsHash": b["paramsHash"]}), await reject(w, c, b["id"])):
        assert (res.status_code, res.json()["code"]) == (404, "NOT_FOUND")
    assert (await w.row(b["id"]))["status"] == "proposed" and posts(w) == 0 and w.bookings.create_booking.await_count == 0


async def test_a_walk_in_action_is_not_found_on_the_booking_routes(w):
    c, a = await made(w)
    res = await w.approve(c, a["id"], HASH)
    assert (res.status_code, res.json()["code"]) == (404, "NOT_FOUND")
    assert (await w.reject(c, a["id"])).status_code == 404
    assert (await w.row(a["id"]))["status"] == "proposed" and posts(w) + w.bookings.create_booking.await_count == 0


@pytest.mark.parametrize(
    "extra",
    [
        {"stationId": S1},
        {"carId": CAR_ID},
        {"tariffPaisePerKwh": 1},
        {"chargerIndex": 0},
        {"startsAt": "2026-12-11T09:30:00.000Z"},
        {"driverId": OTHER_DRIVER_ID},
        {"clientRequestId": "a" * 32},
    ],
)
async def test_the_body_takes_the_hash_only(w, extra):
    c, a = await made(w)
    assert (await approve(w, c, a["id"], {"paramsHash": HASH, **extra})).status_code == 400
    assert posts(w) == 0


async def test_needs_a_signed_in_driver(w):
    c, a = await made(w)
    res = await w.client.post(f"/conversations/{c}/walk-in-actions/{a['id']}/approve", json={"paramsHash": HASH})
    assert res.status_code == 401


# ---------- expired and stale proposals ----------


async def test_an_expired_proposal_is_refused_and_recorded(w):
    c, a = await made(w)
    await w.past_deadline(a["id"])
    res = await approve(w, c, a["id"])
    assert (res.status_code, res.json()["code"]) == (409, "ACTION_NOT_PENDING")
    assert (await w.row(a["id"]))["status"] == "expired" and posts(w) == 0


def station_now(tariff=1800, status="available", chargers=((60, True, "free"),)):
    async def availability(_c, ids, *_):
        return {**availability_for([S3]), "stations": [avail_of(S3, "Fort Kochi Fast", tariff, status, list(chargers))]}

    return availability


def no_cars(w):
    w.reads.list_cars.side_effect = lambda *_: []


def no_battery(w):
    cars = w.reads.list_cars.side_effect()
    w.reads.list_cars.side_effect = lambda *_: [{k: v for k, v in car.items() if k != "batteryKwh"} for car in cars]


def station_gone(w):
    async def availability(*_):
        return {**availability_for([S3]), "stations": [], "unavailableStationIds": [S3]}

    w.reads.charger_availability.side_effect = availability


def connector_gone(w):
    w.reads.charger_availability.side_effect = station_now(chargers=((60, False, "free"),))


def price_changed(w):
    w.reads.charger_availability.side_effect = station_now(tariff=2100)


@pytest.mark.parametrize(
    ("change", "code"),
    [
        (no_cars, "CAR_UNAVAILABLE"),
        (no_battery, "CAR_UNAVAILABLE"),
        (station_gone, "STATION_UNAVAILABLE"),
        (connector_gone, "CONNECTOR_MISMATCH"),
        (price_changed, "DETAILS_CHANGED"),
    ],
)
async def test_changed_facts_make_it_stale(w, change, code):
    c, a = await made(w)
    change(w)
    out = await outcome(w, c, a["id"])
    assert (out["status"], out["failure"]["stage"], out["failure"]["code"]) == ("stale", "before_create", code)
    assert "Nothing was requested" in out["failure"]["message"]
    assert posts(w) == 0 and (await w.row(a["id"])).get("live") is None
    no_booking(w)


async def test_a_walk_in_already_in_progress_fails_before_create(w):
    c, a = await made(w)
    w.walk_ins.active = True
    out = await outcome(w, c, a["id"])
    assert (out["status"], out["failure"]["code"]) == ("failed_before_create", "ALREADY_ACTIVE") and posts(w) == 0


async def test_unreachable_while_checking_fails_before_create(w):
    c, a = await made(w)
    working = w.reads.list_cars.side_effect
    w.reads.list_cars.side_effect = EvSpotUnavailableError("network")
    out = await outcome(w, c, a["id"])
    assert (out["status"], out["failure"]["code"]) == ("failed_before_create", "UPSTREAM_UNAVAILABLE") and posts(w) == 0
    w.reads.list_cars.side_effect = working
    assert (await w.propose_walk_in(c, S3)).status_code == 201


@pytest.mark.parametrize(
    "availability",
    [
        station_now(chargers=((60, True, "in_use"),)),
        station_now(chargers=((60, True, "in_use"), (30, True, "reserved"))),
    ],
)
async def test_warnings_are_not_refusals(w, availability):
    c, a = await made(w)
    w.reads.charger_availability.side_effect = availability
    assert (await outcome(w, c, a["id"]))["status"] == "succeeded" and posts(w) == 1


@pytest.mark.parametrize("status", ["busy", "offline"])
async def test_a_station_that_turned_busy_or_offline_is_not_asked(w, status):
    c, a = await made(w)
    w.reads.charger_availability.side_effect = station_now(status=status)
    out = await outcome(w, c, a["id"])
    assert (out["status"], out["failure"]["code"]) == ("stale", "STATION_CLOSED") and posts(w) == 0


# ---------- what EV Spot answers ----------


async def test_a_refusal_fails_before_creation_with_its_message(w):
    c, a = await made(w)
    w.walk_ins.mode = "refused"
    out = await outcome(w, c, a["id"])
    assert (out["status"], out["failure"]["stage"], out["failure"]["code"]) == ("failed_before_create", "before_create", "VALIDATION")
    assert "not taking walk-ins" in out["failure"]["message"] and not w.walk_ins.created


async def test_a_401_gives_the_claim_back(w):
    c, a = await made(w)
    w.walk_ins.mode = "unauthenticated"
    assert (await approve(w, c, a["id"])).status_code == 401
    row = await w.row(a["id"])
    assert (row["status"], row["live"]) == ("proposed", True)
    w.walk_ins.mode = "ok"
    assert (await outcome(w, c, a["id"]))["status"] == "succeeded" and len(w.walk_ins.created) == 1


@pytest.mark.parametrize(
    ("mode", "code"),
    [("timeout_after_create", "TIMEOUT"), ("timeout_before_create", "TIMEOUT"), ("server_error", "SERVER_ERROR"), ("malformed_after_create", "BAD_RESPONSE")],
)
async def test_an_ambiguous_answer_is_unknown_never_a_failure(w, mode, code):
    c, a = await made(w)
    w.walk_ins.mode = mode
    out = await outcome(w, c, a["id"])
    assert out["status"] == "outcome_unknown" and "result" not in out
    row = await w.row(a["id"])
    assert (row["status"], row["live"], row["failure"]["stage"], row["failure"]["code"]) == ("outcome_unknown", True, "after_unknown", code)


# ---------- settling an unknown outcome ----------


async def test_a_read_finds_the_walk_in_by_its_key(w):
    c, a = await unknown(w, "timeout_after_create")
    read = await w.read(c)
    assert (read["id"], read["status"], read["result"]["walkInStatus"]) == (a["id"], "succeeded", "requested")
    assert posts(w) == 1 and len(w.walk_ins.created) == 1


@pytest.mark.parametrize(("first", "hidden"), [("timeout_after_create", True), ("timeout_before_create", False)])
async def test_the_same_key_resend_settles_it_once(w, first, hidden):
    c, a = await unknown(w, first)
    w.walk_ins.mode, w.walk_ins.hide_from_list = "ok", hidden
    assert (await w.read(c))["status"] == "succeeded"
    assert posts(w) == 2 and len(w.walk_ins.created) == 1
    assert {s["clientRequestId"] for s in sent(w)} == {await key_of(w, a["id"])}


async def test_a_second_approval_settles_it_and_an_empty_list_never_fails_it(w):
    c, a = await unknown(w)
    assert (await outcome(w, c, a["id"]))["status"] == "outcome_unknown"
    w.walk_ins.mode = "ok"
    assert (await outcome(w, c, a["id"]))["status"] == "succeeded"


@pytest.mark.parametrize("mode", ["server_error", "refused", "timeout_before_create"])
async def test_a_failed_resend_stays_unknown(w, mode):
    c, a = await unknown(w)
    w.walk_ins.mode = mode
    for _ in range(2):
        assert (await w.read(c))["status"] == "outcome_unknown"
    assert (await w.row(a["id"]))["status"] == "outcome_unknown"


async def test_approved_before_the_deadline_is_recovered_after_it(w):
    c, a = await made(w)
    w.walk_ins.mode = "timeout_after_create"
    await w.patch_row(a["id"], {"expiresAt": datetime.now(UTC) + timedelta(seconds=2)})
    assert (await outcome(w, c, a["id"]))["status"] == "outcome_unknown"
    await w.past_deadline(a["id"])
    w.walk_ins.mode, w.walk_ins.hide_from_list = "ok", True  # only the same-key resend can settle it
    assert (await w.read(c))["status"] == "outcome_unknown" and posts(w) == 1  # the read sent nothing
    out = await outcome(w, c, a["id"])
    assert (out["id"], out["status"], out["result"]["walkInStatus"]) == (a["id"], "succeeded", "requested")
    body = {"stationId": S3, "carId": CAR_ID, "clientRequestId": await key_of(w, a["id"])}
    assert sent(w) == [body, body] and len(w.walk_ins.created) == 1


async def test_after_the_deadline_only_the_drivers_tap_sends(w):
    c, a = await unknown(w)
    await w.past_deadline(a["id"])
    w.walk_ins.mode = "ok"
    for _ in range(3):
        assert (await w.read(c))["status"] == "outcome_unknown"
    assert posts(w) == 1 and not w.walk_ins.created
    res = await approve(w, c, a["id"])
    assert (res.status_code, res.json()["data"]["action"]["status"]) == (200, "succeeded")
    assert (await approve(w, c, a["id"])).json()["data"]["replayed"] is True
    assert posts(w) == 2 and len(w.walk_ins.created) == 1 and {s["clientRequestId"] for s in sent(w)} == {await key_of(w, a["id"])}


async def test_after_the_deadline_an_ambiguous_resend_stays_unknown(w):
    c, a = await unknown(w)
    await w.past_deadline(a["id"])
    for mode in ("server_error", "refused", "timeout_before_create"):
        w.walk_ins.mode = mode
        assert (await outcome(w, c, a["id"]))["status"] == "outcome_unknown"
        assert (await w.read(c))["status"] == "outcome_unknown"


async def test_after_the_deadline_a_read_still_finds_a_listed_walk_in(w):
    c, a = await unknown(w, "timeout_after_create")
    await w.past_deadline(a["id"])
    assert (await w.read(c))["status"] == "succeeded" and posts(w) == 1


async def test_sending_again_needs_the_shown_hash(w):
    c, a = await unknown(w)
    await w.past_deadline(a["id"])
    w.walk_ins.mode = "ok"
    res = await approve(w, c, a["id"], {"paramsHash": "a" * 64})
    assert (res.status_code, res.json()["code"]) == (409, "ACTION_CHANGED") and posts(w) == 1


async def test_an_expired_unapproved_proposal_never_reaches_ev_spot(w):
    c, a = await made(w)
    await w.past_deadline(a["id"])
    w.walk_ins.list_walk_ins.reset_mock()  # the proposal itself read the driver's walk-ins
    res = await approve(w, c, a["id"])
    assert (res.status_code, res.json()["code"]) == (409, "ACTION_NOT_PENDING")
    assert (await w.read(c))["status"] == "expired" and (await approve(w, c, a["id"])).status_code == 409
    assert posts(w) == 0 and w.walk_ins.list_walk_ins.await_count == 0
    b = await propose(w, c)
    assert b["id"] != a["id"] and await key_of(w, b["id"]) != await key_of(w, a["id"]) and posts(w) == 0


async def test_concurrent_reconciliations_create_one_walk_in(w):
    c, a = await unknown(w)
    await w.past_deadline(a["id"])
    w.walk_ins.mode = "slow"
    results = await asyncio.gather(w.get(c), w.get(c), approve(w, c, a["id"]), approve(w, c, a["id"]), w.get(c))
    assert [r.status_code for r in results] == [200] * 5 and len(w.walk_ins.created) == 1
    assert {s["clientRequestId"] for s in sent(w)} == {await key_of(w, a["id"])}
    assert (await w.row(a["id"]))["status"] == "succeeded"
    assert (await w.read(c))["result"]["walkInId"] == next(iter(w.walk_ins.created.values()))["id"]


async def test_only_the_exact_key_matches(w):
    c, a = await unknown(w)
    other = "some-other-key-0000000000"
    w.walk_ins.created[other] = w.walk_ins.walk_in(other, S3, active=False, status="completed")
    w.walk_ins.mode = "server_error"
    read = await w.read(c)
    assert read["status"] == "outcome_unknown" and "result" not in read


async def test_a_lost_claim_is_settled_on_read_with_the_same_key(w):
    c, a = await made(w)
    await w.actions.claim(DRIVER_ID, c, a["id"], HASH, "r-dead", datetime.now(UTC) - timedelta(minutes=2), 1000, "walk_in")
    read = await w.read(c)
    assert (read["id"], read["status"]) == (a["id"], "succeeded")
    assert [s["clientRequestId"] for s in sent(w)] == [await key_of(w, a["id"])]
    no_booking(w)


async def test_a_restarted_service_keeps_the_key(build, w):  # noqa: F811
    c, a = await unknown(w)
    w.walk_ins.mode = "ok"
    restarted = build(walk_ins=w.walk_ins)
    assert (await restarted.read(c))["status"] == "succeeded"
    assert [s["clientRequestId"] for s in sent(w)] == [await key_of(w, a["id"])] * 2


async def test_an_unknown_outcome_blocks_a_second_proposal(w):
    c, a = await unknown(w, "server_error")
    assert (await w.propose_walk_in(c, S3)).status_code == 409
    assert (await w.row(a["id"]))["status"] == "outcome_unknown"


# ---------- rejecting ----------


async def test_rejects_repeatably_and_sends_nothing(w):
    c, a = await made(w)
    res = await reject(w, c, a["id"])
    assert (res.status_code, res.json()["data"]["action"]["status"]) == (200, "rejected")
    assert (await reject(w, c, a["id"])).json()["data"]["action"]["status"] == "rejected"
    assert posts(w) == 0 and (await w.row(a["id"])).get("live") is None
    assert (await approve(w, c, a["id"])).status_code == 409


async def test_rejecting_as_another_driver_or_conversation_is_404(w):
    c, a = await made(w)
    assert (await reject(w, c, a["id"], OTHER_DRIVER_ID)).status_code == 404
    assert (await reject(w, await w.new_conversation(), a["id"])).status_code == 404
    assert (await w.row(a["id"]))["status"] == "proposed"


async def test_reject_never_changes_an_approving_or_unknown_action(w):
    c, a = await unknown(w)
    res = await reject(w, c, a["id"])
    assert (res.status_code, res.json()["code"]) == (409, "ACTION_NOT_PENDING")
    assert (await w.row(a["id"]))["status"] == "outcome_unknown"
    c2, b = await made(w)
    await w.actions.claim(DRIVER_ID, c2, b["id"], HASH, "r-live", datetime.now(UTC), 60_000, "walk_in")
    assert (await reject(w, c2, b["id"])).status_code == 409 and (await w.row(b["id"]))["status"] == "approving"


# ---------- the durable key ----------


def test_the_key_is_stable_per_action_and_driver():
    a = {"_id": "64b0000000000000000000e1", "driverId": DRIVER_ID}
    key = walk_in_request_key(a)
    assert WALK_IN_REQUEST_KEY_PATTERN.match(key) and key == walk_in_request_key(dict(a)) and a["_id"] not in key
    assert key == hashlib.sha256(f"walk-in:{DRIVER_ID}:64b0000000000000000000e1".encode()).hexdigest()
    ids = [f"{i:024x}" for i in range(1, 21)]
    assert len({walk_in_request_key({"_id": i, "driverId": d}) for d in ids for i in ids}) == 400


async def test_the_key_is_stored_nowhere_and_differs_per_action(w):
    c, a = await made(w)
    await reject(w, c, a["id"])
    b = await propose(w, c)
    w.walk_ins.mode = "timeout_before_create"
    await approve(w, c, b["id"])
    key = await key_of(w, b["id"])
    assert key != await key_of(w, a["id"]) and [s["clientRequestId"] for s in sent(w)] == [key]
    assert key not in json.dumps(await w.row(b["id"]), default=str)


# ---------- isolation from bookings ----------


async def test_settling_a_walk_in_never_calls_the_booking_side(w):
    c, _ = await unknown(w)
    w.walk_ins.mode = "ok"
    await w.get(c)
    no_booking(w)


async def test_a_bookings_unknown_outcome_is_not_the_walk_in_reconcilers(w):
    c, b = await w.proposed()
    await w.actions.claim(DRIVER_ID, c, b["id"], b["paramsHash"], "r-booking", datetime.now(UTC), 60_000, "booking")
    await w.actions.finish(DRIVER_ID, b["id"], "r-booking", "outcome_unknown", {"failure": {"stage": "after_unknown", "code": "TIMEOUT"}})
    read = (await w.client.get(f"/conversations/{c}", headers=as_driver())).json()["data"]["actions"][0]
    assert read["kind"] == "booking"
    assert posts(w) == 0 and w.walk_ins.list_walk_ins.await_count == 0
