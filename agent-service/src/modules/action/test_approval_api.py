"""
Approve and reject over HTTP: revalidation, the one booking write, the error map, unknown outcomes and their
reconciliation, concurrency and rate limits, so every test can count exactly how many POSTs were made and how many
bookings exist.
"""

import asyncio
import json
from datetime import UTC, datetime, timedelta

import pytest
from bson import ObjectId

from src.modules.action.rules.walk_in_params import parse_walk_in_params
from src.modules.action.services.approval_service import ApprovalService
from src.modules.action.services.reconcile_service import ReconcileService
from src.modules.agent.orchestration.replies import TEMPLATES
from src.modules.evspot.errors import EvSpotApiError, EvSpotUnavailableError
from src.test.action_fixtures import build, database, evspot, world  # noqa: F401
from src.test.action_world import as_driver, quote, say
from src.test.fakes import CAR_ID, S1, ScriptedLlm, calls, says, slots_for
from src.test.stub_server import DRIVER_ID, OTHER_DRIVER_ID

DATABASE = "evspot_agent_approval_test"


# ---------- approving ----------


async def test_creates_the_booking_once_with_the_stored_params(world):
    cid, action = await world.proposed()
    res = await world.approve(cid, action["id"], action["paramsHash"])
    assert res.status_code == 200 and "replayed" not in res.json()["data"]
    a = res.json()["data"]["action"]
    assert a["status"] == "succeeded"
    result = a["result"]
    assert (result["bookingId"], result["reference"], result["bookingStatus"], result["bookingFeePaise"]) == (world.bookings.store[0]["id"], "BKG-00000001", "pending", 3000)
    assert result["message"] == "Request sent (BKG-00000001). The station has not confirmed yet. ₹30 was taken from your wallet."
    creds, req = world.bookings.create_booking.await_args.args[:2]
    assert world.bookings.create_booking.await_count == 1 and creds.session_key == DRIVER_ID
    assert req == {"stationId": S1, "carId": CAR_ID, "startsAt": "2026-12-11T09:30:00.000Z", "socCurrent": 20, "socTarget": 80, "chargerIndex": 0, "clientRequestId": action["id"]}
    assert "live" not in await world.row(action["id"])


async def test_repeating_returns_the_stored_result(world):
    cid, action = await world.proposed()
    first = await world.approved(cid, action)
    again = (await world.approve(cid, action["id"], action["paramsHash"])).json()["data"]
    assert again["replayed"] is True and again["action"]["result"] == first["result"]
    assert world.bookings.create_booking.await_count == 1


async def test_concurrent_approvals_send_one_booking(world):
    cid, action = await world.proposed()
    results = await asyncio.gather(*[world.approve(cid, action["id"], action["paramsHash"]) for _ in range(10)])
    assert all(r.status_code == 200 for r in results)
    assert world.bookings.create_booking.await_count == 1 and len(world.bookings.store) == 1
    data = [r.json()["data"] for r in results]
    assert len([d for d in data if not d.get("replayed") and not d.get("inProgress")]) == 1
    assert all(d["action"]["status"] == "approving" for d in data if d.get("inProgress"))
    assert (await world.row(action["id"]))["status"] == "succeeded"


def held(world):
    """Holds the next POST /bookings inside EV Spot."""
    world.bookings.gate = (asyncio.Event(), asyncio.Event())
    return world.bookings.gate


async def test_an_approval_during_the_ev_spot_call_sends_nothing(world):
    cid, action = await world.proposed()
    entered, release = held(world)
    first = asyncio.create_task(world.approved(cid, action))
    await entered.wait()
    second = await world.approve(cid, action["id"], action["paramsHash"])
    assert second.status_code == 200
    assert (second.json()["data"]["inProgress"], second.json()["data"]["action"]["status"]) == (True, "approving")
    release.set()
    assert (await first)["status"] == "succeeded"
    assert world.bookings.create_booking.await_count == 1


@pytest.mark.parametrize(
    "body",
    [{}, {"paramsHash": "abc"}, {"paramsHash": "a" * 64, "stationId": S1}, {"paramsHash": "a" * 64, "approved": True}],
)
async def test_refuses_a_bad_approval_body(world, body):
    cid, action = await world.proposed()
    res = await world.client.post(f"/conversations/{cid}/actions/{action['id']}/approve", headers=as_driver(), json=body)
    assert res.status_code == 400 and world.bookings.create_booking.await_count == 0
    assert (await world.row(action["id"]))["status"] == "proposed"


async def test_another_hash_is_action_changed(world):
    cid, action = await world.proposed()
    res = await world.approve(cid, action["id"], "b" * 64)
    assert (res.status_code, res.json()["code"]) == (409, "ACTION_CHANGED")
    assert world.bookings.create_booking.await_count == 0


async def test_another_driver_conversation_or_action_is_not_found(world):
    cid, action = await world.proposed()
    assert (await world.approve(cid, action["id"], action["paramsHash"], OTHER_DRIVER_ID)).status_code == 404
    other = await world.new_conversation()
    assert (await world.approve(other, action["id"], action["paramsHash"])).status_code == 404
    assert (await world.approve(cid, str(ObjectId()), action["paramsHash"])).status_code == 404
    assert world.bookings.create_booking.await_count == 0
    assert (await world.row(action["id"]))["status"] == "proposed"


async def test_expired_rejected_or_superseded_cannot_be_approved(world):
    async def refused(cid, action):
        return (await world.approve(cid, action["id"], action["paramsHash"])).json()["code"] == "ACTION_NOT_PENDING"

    cid, action = await world.proposed()
    await world.past_deadline(action["id"])
    assert await refused(cid, action)
    cid, action = await world.proposed()
    await world.reject(cid, action["id"])
    assert await refused(cid, action)
    cid, action = await world.proposed()
    await world.propose_again(cid, socTarget=90)
    assert await refused(cid, action)
    assert world.bookings.create_booking.await_count == 0


# ---------- revalidation before the booking is sent ----------


async def test_a_slot_taken_since_the_proposal_is_stale(world):
    cid, action = await world.proposed()

    def fewer(_c, q, *_):
        listed = slots_for(q["stationId"], q["date"])
        return {**listed, "chargers": [{**c, "slots": c["slots"][1:]} for c in listed["chargers"]]}

    world.reads.booking_slots.side_effect = fewer
    a = await world.approved(cid, action)
    assert (a["status"], a["failure"]["stage"], a["failure"]["code"]) == ("stale", "before_create", "SLOT_UNAVAILABLE")
    assert a["failure"]["message"] == "That slot is no longer available. Nothing was booked."
    assert world.bookings.create_booking.await_count == 0


@pytest.mark.parametrize(
    "change",
    [{"tariffPaisePerKwh": 2000}, {"amountPaise": 5000, "bookingFeePaise": 5000}, {"energyKwh": 30}, {"chargerId": "EVS-d1-C2"}],
)
async def test_a_changed_quote_is_stale(world, change):
    cid, action = await world.proposed()
    world.quote.return_value = quote(**change)
    a = await world.approved(cid, action)
    assert a["status"] == "stale" and world.bookings.create_booking.await_count == 0
    if "chargerId" not in change:
        assert a["failure"]["code"] == "DETAILS_CHANGED"


@pytest.mark.parametrize(
    ("balance", "error", "code"),
    [(2999, None, "INSUFFICIENT_BALANCE"), (None, EvSpotUnavailableError("network"), "UPSTREAM_UNAVAILABLE")],
)
async def test_fails_before_creation(world, balance, error, code):
    cid, action = await world.proposed()
    if balance:
        world.wallet.return_value = {"balancePaise": balance}
    else:
        world.quote.side_effect = error
    a = await world.approved(cid, action)
    assert (a["status"], a["failure"]["stage"], a["failure"]["code"]) == ("failed_before_create", "before_create", code)
    assert world.bookings.create_booking.await_count == 0


@pytest.mark.parametrize(("error", "status"), [(EvSpotApiError(401, "UNAUTHENTICATED", "Please sign in."), 401), (RuntimeError("bug"), 500)])
async def test_a_failure_while_rechecking_gives_the_claim_back(world, error, status):
    cid, action = await world.proposed()
    world.wallet.side_effect = [error, {"balancePaise": 12000}]
    assert (await world.approve(cid, action["id"], action["paramsHash"])).status_code == status
    assert (await world.row(action["id"]))["status"] == "proposed" and world.bookings.create_booking.await_count == 0
    assert (await world.approved(cid, action))["status"] == "succeeded"
    assert world.bookings.create_booking.await_count == 1


# ---------- EV Spot's answer to the booking ----------


@pytest.mark.parametrize(
    ("status", "code", "message"),
    [
        (400, "INSUFFICIENT_BALANCE", "Your wallet balance is too low."),
        (409, "SLOT_TAKEN", "That slot was just taken."),
        (409, "DRIVER_ALREADY_BOOKED", "You already have a booking at that time."),
        (404, "NOT_FOUND", "Station not found."),
    ],
)
async def test_a_refusal_is_final_with_ev_spots_message(world, status, code, message):
    cid, action = await world.proposed()
    world.bookings.next.append((status, code, message))
    a = await world.approved(cid, action)
    assert a["status"] == "failed_before_create"
    assert a["failure"] == {"stage": "before_create", "code": code, "message": f"{message} Nothing was booked."}
    assert world.bookings.store == []
    assert (await world.approved(cid, action))["status"] == "failed_before_create"  # terminal
    assert world.bookings.create_booking.await_count == 1


async def test_401_on_the_booking_goes_back_to_proposed(world):
    cid, action = await world.proposed()
    world.bookings.next.append("unauthorized")
    assert (await world.approve(cid, action["id"], action["paramsHash"])).status_code == 401
    assert (await world.row(action["id"]))["status"] == "proposed"
    assert (await world.approved(cid, action))["status"] == "succeeded"
    assert len(world.bookings.store) == 1


@pytest.mark.parametrize("behaviour", ["timeout_before_commit", "server_error", "in_progress"])
async def test_unclear_answers_are_unknown_never_a_failure(world, behaviour):
    cid, action = await world.proposed()
    world.bookings.next.append(behaviour)
    a = await world.approved(cid, action)
    assert (a["status"], a["failure"]["stage"]) == ("outcome_unknown", "after_unknown")
    assert a["failure"]["message"] == "Checking whether your request went through…"


# ---------- unknown outcomes are reconciled, never sent as a new booking ----------


async def unknown(world, *behaviours):
    cid, action = await world.proposed()
    world.bookings.next.extend(behaviours)
    assert (await world.approved(cid, action))["status"] == "outcome_unknown"
    return cid, action


async def test_a_read_finds_the_booking_by_its_key(world):
    cid, action = await unknown(world, "timeout_after_commit")
    a = await world.read(cid)
    assert (a["id"], a["status"], a["result"]["bookingId"], a["result"]["bookingStatus"]) == (action["id"], "succeeded", world.bookings.store[0]["id"], "pending")
    assert world.bookings.create_booking.await_count == 1 and len(world.bookings.store) == 1


async def test_approving_again_reconciles_instead_of_sending(world):
    cid, action = await unknown(world, "timeout_after_commit")
    assert (await world.approved(cid, action))["status"] == "succeeded"
    assert world.bookings.create_booking.await_count == 1


async def test_within_the_deadline_the_same_key_is_sent_again(world):
    cid, action = await unknown(world, "timeout_before_commit")
    assert (await world.read(cid))["status"] == "succeeded"
    assert world.bookings.create_booking.await_count == 2
    assert world.bookings.create_booking.await_args_list[1].args[1]["clientRequestId"] == action["id"]
    assert len(world.bookings.store) == 1


async def test_many_readers_resolve_it_once(world):
    cid, action = await unknown(world, "timeout_before_commit")
    await asyncio.gather(*[world.read(cid) for _ in range(6)])
    assert len(world.bookings.store) == 1
    row = await world.row(action["id"])
    assert row["status"] == "succeeded" and [h["status"] for h in row["history"]].count("succeeded") == 1


async def test_past_the_deadline_the_key_is_closed_and_failure_is_final(world):
    cid, action = await unknown(world, "timeout_before_commit")
    await world.past_deadline(action["id"])
    a = await world.read(cid)
    assert (a["status"], a["failure"]["stage"], a["failure"]["code"]) == ("failed_before_create", "after_unknown", "NOT_CREATED")
    assert world.bookings.close_booking_request.await_count == 1
    assert world.bookings.create_booking.await_count == 1  # no re-send after the deadline
    # The original, delayed on the network, finally arrives: refused, and nothing is booked or charged.
    with pytest.raises(EvSpotApiError) as e:
        await world.bookings.create_booking(*world.bookings.create_booking.await_args_list[0].args)
    assert e.value.code == "REQUEST_CLOSED" and world.bookings.store == []
    assert (await world.read(cid))["status"] == "failed_before_create"


async def test_still_running_stays_unknown_then_succeeds(world):
    cid, action = await unknown(world, "reached_then_hung")
    await world.past_deadline(action["id"])
    for _ in range(3):
        assert (await world.read(cid))["status"] == "outcome_unknown"
    assert world.bookings.store == []
    world.bookings.finish_running(world.bookings.create_booking.await_args_list[0].args[1])
    a = await world.read(cid)
    assert (a["status"], a["result"]["bookingId"]) == ("succeeded", world.bookings.store[0]["id"])
    assert len(world.bookings.store) == 1


async def test_stalled_is_never_reported_failed_or_re_sent(world):
    cid, action = await unknown(world, "stalled")
    await world.past_deadline(action["id"])
    for _ in range(5):
        assert (await world.read(cid))["status"] == "outcome_unknown"
    assert world.bookings.create_booking.await_count == 1
    assert (await world.row(action["id"]))["failure"]["code"] != "NOT_CREATED"


async def test_a_refused_retry_that_was_the_only_attempt_is_final(world):
    cid, _ = await unknown(world, "timeout_before_commit", (409, "SLOT_TAKEN", "That slot was just taken."))
    a = await world.read(cid)
    assert (a["status"], a["failure"]) == ("failed_before_create", {"stage": "after_unknown", "code": "SLOT_TAKEN", "message": "That slot was just taken."})
    assert world.bookings.store == []


async def test_a_refused_retry_after_an_earlier_attempt_stays_unknown(world):
    cid, action = await unknown(world, "stalled")
    world.bookings.keys[action["id"]] = {"state": "failed", "claims": 1}
    world.bookings.next.append((409, "SLOT_TAKEN", "That slot was just taken."))
    assert (await world.read(cid))["status"] == "outcome_unknown"
    assert world.bookings.keys[action["id"]] == {"state": "failed", "claims": 2}
    assert world.bookings.close_booking_request.await_count == 1


async def test_an_attempt_still_running_leaves_the_key_open(world):
    cid, action = await unknown(world, "reached_then_hung")
    assert (await world.read(cid))["status"] == "outcome_unknown"
    assert world.bookings.close_booking_request.await_count == 0 and world.bookings.keys[action["id"]]["state"] == "processing"


async def test_ev_spot_unreachable_while_reconciling(world):
    cid, _ = await unknown(world, "timeout_before_commit")
    world.bookings.list_bookings.side_effect = EvSpotUnavailableError("network")
    res = await world.get(cid)
    assert res.status_code == 200 and res.json()["data"]["actions"][0]["status"] == "outcome_unknown"


async def test_a_process_that_died_after_the_booking_was_made(world, monkeypatch):
    cid, action = await world.proposed()

    async def died(*_, **__):
        raise RuntimeError("process died")

    with monkeypatch.context() as m:
        m.setattr(world.actions, "finish", died)
        assert (await world.approve(cid, action["id"], action["paramsHash"])).status_code == 500
    assert (await world.row(action["id"]))["status"] == "approving"  # not given back: the booking may exist
    assert len(world.bookings.store) == 1
    await world.patch_row(action["id"], {"claim.leaseUntil": datetime.now(UTC) - timedelta(seconds=1)})
    assert (await world.read(cid))["status"] == "succeeded"
    assert world.bookings.create_booking.await_count == 1


# ---------- rejecting ----------


async def test_rejects_repeatably_and_a_rejected_one_cannot_be_approved(world):
    cid, action = await world.proposed()
    res = await world.reject(cid, action["id"])
    assert (res.status_code, res.json()["data"]["action"]["status"]) == (200, "rejected")
    assert (await world.reject(cid, action["id"])).json()["data"]["action"]["status"] == "rejected"
    assert (await world.approve(cid, action["id"], action["paramsHash"])).status_code == 409
    assert world.bookings.create_booking.await_count == 0


async def test_cannot_reject_a_succeeded_one_or_anothers(world):
    cid, action = await world.proposed()
    assert (await world.reject(cid, action["id"], OTHER_DRIVER_ID)).status_code == 404
    await world.approved(cid, action)
    res = await world.reject(cid, action["id"])
    assert (res.status_code, res.json()["code"]) == (409, "ACTION_NOT_PENDING")
    assert (await world.row(action["id"]))["status"] == "succeeded"


async def test_reject_racing_approve(world):
    for _ in range(5):
        cid, action = await world.proposed()
        await asyncio.gather(world.approve(cid, action["id"], action["paramsHash"]), world.reject(cid, action["id"]))
        assert (await world.row(action["id"]))["status"] in ("succeeded", "rejected")
    keys = [b["clientRequestId"] for b in world.bookings.store]
    assert world.bookings.create_booking.await_count <= 5 and len(set(keys)) == len(keys)


# ---------- limits and guards ----------


async def test_rate_limits_per_driver(build):
    world = build(rate_limits=True)
    cid, action = await world.proposed()
    approvals = [(await world.approve(cid, action["id"], action["paramsHash"])).status_code for _ in range(11)]
    assert approvals == [200] * 10 + [429]
    proposals = [(await world.propose_again(cid)).status_code for _ in range(20)]
    assert proposals[-1] == 429 and 429 not in proposals[:19]  # 1 earlier + 19 here = 20 allowed


async def test_each_request_checks_the_session_once(build, evspot):
    world = build(rate_limits=True)
    cid, action = await world.proposed()
    await world.approve(cid, action["id"], action["paramsHash"])
    assert [r.path for r in evspot.requests].count("/auth/me") == 3  # create conversation, propose, approve


# ---------- typed answers in chat never approve, reject or change an action ----------


async def reply(world, cid, text):
    res = await say(world, cid, text)
    assert res.status_code == 200, res.text
    return res.json()["data"]


async def snapshot(world, action_id):
    row = await world.row(action_id)
    return {k: row.get(k) for k in ("status", "live", "paramsHash", "claim", "result", "failure", "expiresAt")} | {"history": len(row["history"])}


def watch_state_changers(world, monkeypatch):
    """Every method that can move an action or check one with EV Spot. A typed answer may call none of them."""
    called = []

    def forbid(target, name):
        original = getattr(target, name)

        async def wrapper(*args, **kwargs):
            called.append(name)
            return await original(*args, **kwargs)

        monkeypatch.setattr(target, name, wrapper)

    for name in (
        "create",
        "claim",
        "release_claim",
        "finish",
        "resolve_unknown",
        "reject",
        "expire_due",
        "recover_lost_claims",
        "supersede_proposed",
        "cancel_for_conversation",
        "delete_for_conversation",
    ):
        forbid(world.actions, name)
    for name in ("approve", "reject", "reconcile", "reconcile_conversation"):
        assert hasattr(ApprovalService, name)
        forbid(world.approvals, name)
    for name in ("find_booking", "close_key", "succeeded", "not_created"):
        assert hasattr(ReconcileService, name)
        forbid(world.reconciler, name)
    return called


async def test_every_typed_answer_gets_the_card_wording_and_changes_nothing(build, database, monkeypatch):
    world = build(llm=ScriptedLlm())
    cid, action = await world.proposed()
    # A list and a map selection, so a change to the conversation's state would show.
    station = {"stationId": ObjectId(S1), "name": "Marine Drive Hub"}
    conversations = database.db["agent_conversations"]
    now = datetime.now(UTC)
    await conversations.update_one({"_id": ObjectId(cid)}, {"$set": {"state": {"lastResults": [{"position": 1, **station}], "lastResultsAt": now, "selectedStation": {**station, "selectedAt": now}}}})

    async def state():
        return json.dumps((await conversations.find_one({"_id": ObjectId(cid)}))["state"], default=str)

    before_action, before_state, before_calls = await snapshot(world, action["id"]), await state(), world.evspot_calls()
    called = watch_state_changers(world, monkeypatch)
    for text in [
        "yes",
        "Yes, book it.",
        "CONFIRM",
        "  confirm  ",
        "go ahead",
        "approve",
        f"approve {action['paramsHash']}",
        action["paramsHash"],
        "ok 👍",
        "no",
        "cancel it",
        "reject",
        "haan, mat karo",
    ]:
        data = await reply(world, cid, text)
        assert data["assistantMessage"]["text"] == TEMPLATES["USE_ACTION_CARD"], text
        assert (data["meta"]["llmCalls"], data["meta"]["toolCalls"]) == (0, []), text
    monkeypatch.undo()
    assert called == [] and world.llm.requests == [] and world.evspot_calls() == before_calls
    assert world.bookings.create_booking.await_count == 0
    assert await database.db["agent_tool_executions"].count_documents({"conversationId": ObjectId(cid)}) == 0
    assert await snapshot(world, action["id"]) == before_action and await state() == before_state
    shown = await world.read(cid)
    assert (shown["id"], shown["status"]) == (action["id"], "proposed")


async def test_an_ordinary_question_still_gets_an_answer(build):
    world = build(llm=ScriptedLlm(calls("find_compatible_stations", sortBy="cheapest"), says("Here you go.")))
    cid, action = await world.proposed()
    before = await snapshot(world, action["id"])
    data = (await say(world, cid, "Show me the cheapest station.", location={"lat": 9.97, "lng": 76.28})).json()["data"]
    assert data["outcome"] == "answered" and "Cheapest compatible stations" in data["assistantMessage"]["text"]
    assert data["meta"]["toolCalls"] == [{"tool": "find_compatible_stations", "ok": True}]
    assert world.reads.nearby_stations.await_count == 1
    assert await snapshot(world, action["id"]) == before and world.bookings.create_booking.await_count == 0


@pytest.mark.parametrize("text", ["Can you confirm which charger is available?", "Is the charger free? 👍"])
async def test_a_question_is_not_an_answer(build, text):
    world = build(llm=ScriptedLlm(says("Here you go.")))
    cid, action = await world.proposed()
    before = await snapshot(world, action["id"])
    data = await reply(world, cid, text)
    assert data["assistantMessage"]["text"] != TEMPLATES["USE_ACTION_CARD"]
    assert data["meta"]["llmCalls"] == 1 and len(world.llm.requests) == 1
    assert await snapshot(world, action["id"]) == before and world.bookings.create_booking.await_count == 0


async def test_the_approve_button_still_works_and_a_later_yes_sends_nothing(build):
    world = build(llm=ScriptedLlm(says("Done, your booking is confirmed.")))
    cid, action = await world.proposed()
    await reply(world, cid, "yes book it")
    assert (await world.approved(cid, action))["status"] == "succeeded"
    # No request is open now: the message is ordinary chat, and the model's claim is replaced by fixed wording.
    after = await reply(world, cid, "yes")
    assert "confirmed" not in after["assistantMessage"]["text"].lower()
    assert len(world.llm.requests) == 1
    assert world.bookings.create_booking.await_count == 1 and len(world.bookings.store) == 1


async def test_a_typed_confirm_while_approving(build):
    world = build(llm=ScriptedLlm())
    cid, action = await world.proposed()
    entered, release = held(world)
    first = asyncio.create_task(world.approved(cid, action))
    await entered.wait()
    assert (await reply(world, cid, "yes confirm"))["assistantMessage"]["text"] == TEMPLATES["ACTION_IN_PROGRESS"]
    assert (await world.row(action["id"]))["status"] == "approving"
    release.set()
    assert (await first)["status"] == "succeeded"
    assert world.bookings.create_booking.await_count == 1 and world.llm.requests == []


async def test_a_typed_confirm_on_an_unknown_outcome_neither_sends_nor_reconciles(build, monkeypatch):
    world = build(llm=ScriptedLlm())
    cid, action = await unknown(world, "timeout_after_commit")
    listed, before = world.bookings.list_bookings.await_count, await snapshot(world, action["id"])
    called = watch_state_changers(world, monkeypatch)
    for text in ("confirm", "cancel", "yes"):
        assert (await reply(world, cid, text))["assistantMessage"]["text"] == TEMPLATES["ACTION_IN_PROGRESS"], text
    monkeypatch.undo()
    assert called == [] and await snapshot(world, action["id"]) == before
    assert world.bookings.list_bookings.await_count == listed and world.bookings.close_booking_request.await_count == 0
    blocked = await world.delete(cid)
    assert (blocked.status_code, blocked.json()["code"]) == (409, "ACTION_IN_PROGRESS")  # the booking may exist
    a = await world.read(cid)
    assert (a["status"], a["result"]["bookingId"], a["result"]["bookingStatus"]) == ("succeeded", world.bookings.store[0]["id"], "pending")
    assert world.bookings.create_booking.await_count == 1 and len(world.bookings.store) == 1 and world.llm.requests == []


async def test_another_drivers_yes_never_sees_this_proposal(build):
    world = build(llm=ScriptedLlm(says("Hello!")))
    cid, action = await world.proposed()
    before = await snapshot(world, action["id"])
    theirs = await world.new_conversation(OTHER_DRIVER_ID)
    res = await say(world, theirs, "yes", OTHER_DRIVER_ID)
    assert res.status_code == 200 and res.json()["data"]["assistantMessage"]["text"] != TEMPLATES["USE_ACTION_CARD"]
    assert len(world.llm.requests) == 1
    assert (await say(world, cid, "yes", OTHER_DRIVER_ID)).status_code == 404
    assert await snapshot(world, action["id"]) == before and world.bookings.create_booking.await_count == 0


async def test_a_proposal_past_its_deadline_is_not_open(build):
    world = build(llm=ScriptedLlm(says("Hello!")))
    cid, action = await world.proposed()
    await world.past_deadline(action["id"])
    before = await snapshot(world, action["id"])
    assert (await reply(world, cid, "yes"))["assistantMessage"]["text"] != TEMPLATES["USE_ACTION_CARD"]
    assert await snapshot(world, action["id"]) == before
    assert (await world.approve(cid, action["id"], action["paramsHash"])).json()["code"] == "ACTION_NOT_PENDING"
    assert world.bookings.create_booking.await_count == 0


async def test_only_the_new_cards_hash_can_approve(build):
    world = build(llm=ScriptedLlm())
    cid, old = await world.proposed()
    fresh = (await world.propose_again(cid, socTarget=90)).json()["data"]["action"]
    before = [await snapshot(world, old["id"]), await snapshot(world, fresh["id"])]
    assert (await reply(world, cid, f"approve {old['paramsHash']}"))["assistantMessage"]["text"] == TEMPLATES["USE_ACTION_CARD"]
    assert [await snapshot(world, old["id"]), await snapshot(world, fresh["id"])] == before and before[0]["status"] == "superseded"
    assert (await world.approve(cid, old["id"], old["paramsHash"])).json()["code"] == "ACTION_NOT_PENDING"
    assert (await world.approve(cid, fresh["id"], old["paramsHash"])).json()["code"] == "ACTION_CHANGED"
    assert world.bookings.create_booking.await_count == 0
    assert (await world.approved(cid, fresh))["status"] == "succeeded" and world.bookings.create_booking.await_count == 1


# ---------- walk-in actions are not the booking routes' to approve, reject, show or reconcile ----------

WALK_IN, WALK_IN_HASH = parse_walk_in_params({"stationId": S1, "carId": CAR_ID})


async def store_walk_in(world, cid):
    now = datetime.now(UTC)
    action = {"kind": "walk_in", "params": WALK_IN, "paramsHash": WALK_IN_HASH, "expiresAt": now + timedelta(minutes=5), "retainUntil": now + timedelta(days=1)}
    created = await world.actions.create(DRIVER_ID, cid, action)
    assert created["kind"] == "created"
    return str(created["action"]["_id"])


async def walk_in_proposal(world):
    cid = await world.new_conversation()
    return cid, await store_walk_in(world, cid)


def booking_calls(world):
    return world.bookings.create_booking.await_count + world.bookings.list_bookings.await_count + world.bookings.close_booking_request.await_count


async def test_the_booking_routes_never_find_a_walk_in(world):
    cid, wid = await walk_in_proposal(world)
    for res in (await world.approve(cid, wid, WALK_IN_HASH), await world.reject(cid, wid)):
        assert (res.status_code, res.json()["code"]) == (404, "NOT_FOUND")
    assert booking_calls(world) == 0
    row = await world.row(wid)
    assert (row["status"], row["live"], row.get("claim"), len(row["history"])) == ("proposed", True, None, 1)


async def test_a_read_lists_both_kinds_and_leaves_the_walk_in_alone(world):
    cid, booking = await world.proposed()
    await world.reject(cid, booking["id"])
    await store_walk_in(world, cid)
    actions = (await world.get(cid)).json()["data"]["actions"]
    assert [(a["kind"], a["status"]) for a in actions] == [("walk_in", "proposed"), ("booking", "rejected")]
    assert actions[1]["id"] == booking["id"] and booking_calls(world) == 0


async def held_walk_in(world):
    cid, wid = await walk_in_proposal(world)
    await world.actions.claim(DRIVER_ID, cid, wid, WALK_IN_HASH, "r-held", datetime.now(UTC), 60_000, "walk_in")
    return cid, wid


async def test_an_unknown_walk_in_is_not_reconciled_with_booking_calls(world):
    cid, wid = await held_walk_in(world)
    await world.actions.finish(DRIVER_ID, wid, "r-held", "outcome_unknown", {"failure": {"stage": "after_unknown", "code": "TIMEOUT"}})
    for _ in range(3):
        assert (await world.get(cid)).status_code == 200
    assert booking_calls(world) == 0 and (await world.row(wid))["status"] == "outcome_unknown"


async def test_another_driver_gets_the_same_404_for_a_walk_in(world):
    cid, wid = await walk_in_proposal(world)
    assert (await world.approve(cid, wid, WALK_IN_HASH, OTHER_DRIVER_ID)).status_code == 404
    assert (await world.reject(cid, wid, OTHER_DRIVER_ID)).status_code == 404
    assert (await world.row(wid))["status"] == "proposed"


async def test_deleting_the_conversation_with_a_walk_in(world):
    cid, _ = await walk_in_proposal(world)
    assert (await world.delete(cid)).status_code == 204
    cid, wid = await held_walk_in(world)
    refused = await world.delete(cid)
    assert (refused.status_code, refused.json()["code"]) == (409, "ACTION_IN_PROGRESS")
    assert (await world.row(wid))["status"] == "approving"
