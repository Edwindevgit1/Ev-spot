"""
What a chat turn does, and says, while a booking or a walk-in request is in the conversation. A typed message must never
approve, reject, cancel, send or reconcile anything, so every EV Spot call is counted and the stored action is compared.
"""

import json
from datetime import UTC, datetime, timedelta

import pytest

from src.modules.action.rules.walk_in_params import parse_walk_in_params
from src.modules.agent.orchestration.action_wording import WALK_IN_TEMPLATES, status_text, typed_reply_text
from src.modules.agent.orchestration.replies import TEMPLATES
from src.test.action_fixtures import build, database, evspot, world  # noqa: F401
from src.test.action_world import say
from src.test.fakes import CAR_ID, S3, Api, AsyncMock, ScriptedLlm, avail_of, availability_for, says
from src.test.stub_server import DRIVER_ID, OTHER_DRIVER_ID

DATABASE = "evspot_agent_action_chat_test"
WALK_IN_HASH = parse_walk_in_params({"stationId": S3, "carId": CAR_ID})[1]
HASH = "9f2c" * 16
TYPED = ["yes", "no", "confirm", "approve", "reject", "cancel", "go ahead", "haan", "nahi", "👍", "👎", "✅", f"approve {HASH}", HASH]
HERE = {"lat": 9.97, "lng": 76.28}


@pytest.fixture
def chat(build):
    def make(**options):
        return build(walk_ins=True, llm=ScriptedLlm(*[says("Here you go.")] * 12), **options)

    return make


async def reply(world, cid, text, user=DRIVER_ID):
    res = await say(world, cid, text, user, location=HERE)
    assert res.status_code == 200, res.text
    return res.json()["data"]["assistantMessage"]["text"]


async def propose(world, kind="walk_in", cid=None):
    cid = cid or await world.new_conversation()
    res = await (world.propose_walk_in(cid, S3) if kind == "walk_in" else world.propose_again(cid))
    assert res.status_code == 201, res.text
    return cid, res.json()["data"]["action"]


async def approve_walk_in(world, cid, action_id):
    return await world.walk_in_decision("approve", cid, action_id, {"paramsHash": WALK_IN_HASH})


async def core(world, action_id):
    """Everything an action's state is made of. A turn only extends the retention date (housekeeping)."""
    row = await world.row(action_id)
    return json.dumps({k: v for k, v in row.items() if k not in ("retainUntil", "updatedAt")}, default=str)


def writes(world):
    return world.walk_ins.create_walk_in.await_count + world.bookings.create_booking.await_count


@pytest.mark.parametrize("kind", ["walk_in", "booking"])
@pytest.mark.parametrize("text", TYPED)
async def test_a_typed_message_gets_the_card_wording_for_its_kind(chat, kind, text):
    world = chat()
    cid, a = await propose(world, kind)
    before, calls = await core(world, a["id"]), world.evspot_calls()
    said = await reply(world, cid, text)
    if kind == "walk_in":
        assert said == typed_reply_text({"kind": "walk_in", "status": "proposed"}) and "walk-in card" in said and "booking" not in said.lower()
    else:
        assert said == TEMPLATES["USE_ACTION_CARD"] and "walk" not in said.lower()
    assert await core(world, a["id"]) == before
    assert world.evspot_calls() == calls and world.llm.requests == []


async def test_a_walk_in_being_sent(chat):
    world = chat()
    cid, a = await propose(world)
    await world.actions.claim(DRIVER_ID, cid, a["id"], WALK_IN_HASH, "r-live", datetime.now(UTC), 60_000, "walk_in")
    before, calls = await core(world, a["id"]), world.evspot_calls()
    for text in ("yes", "cancel", "confirm"):
        assert await reply(world, cid, text) == WALK_IN_TEMPLATES["ACTION_IN_PROGRESS"]
    assert await core(world, a["id"]) == before and world.evspot_calls() == calls


async def unknown_walk_in(chat):
    world = chat(walk_in_timeout=True)
    cid, a = await propose(world)
    assert (await approve_walk_in(world, cid, a["id"])).json()["data"]["action"]["status"] == "outcome_unknown"
    return world, cid, a


async def test_an_unknown_walk_in_is_neither_reconciled_nor_sent_again_by_chat(chat):
    world, cid, a = await unknown_walk_in(chat)
    before = await core(world, a["id"])
    sent, listed = world.walk_ins.create_walk_in.await_count, world.walk_ins.list_walk_ins.await_count
    for text in ("yes", "no", "cancel", "confirm", "👍"):
        assert await reply(world, cid, text) == WALK_IN_TEMPLATES["OUTCOME_UNKNOWN"]
    await reply(world, cid, "try again")  # not an answer: normal handling, which only reads
    assert (world.walk_ins.create_walk_in.await_count, world.walk_ins.list_walk_ins.await_count) == (sent, listed)
    assert await core(world, a["id"]) == before and (await world.row(a["id"]))["status"] == "outcome_unknown"


async def test_a_lapsed_claim_reads_as_unknown_without_being_moved(chat):
    world = chat()
    cid, a = await propose(world)
    await world.actions.claim(DRIVER_ID, cid, a["id"], WALK_IN_HASH, "r-dead", datetime.now(UTC) - timedelta(seconds=120), 1000, "walk_in")
    calls = world.evspot_calls()
    assert await reply(world, cid, "yes") == WALK_IN_TEMPLATES["OUTCOME_UNKNOWN"]
    assert (await world.row(a["id"]))["status"] == "approving" and world.evspot_calls() == calls


async def test_an_expired_proposal_has_no_card_to_point_at(chat):
    world = chat()
    cid, a = await propose(world)
    await world.past_deadline(a["id"])
    assert await reply(world, cid, "yes") != typed_reply_text({"kind": "walk_in", "status": "proposed"})
    assert writes(world) == 0 and (await world.row(a["id"]))["status"] == "proposed"  # a turn never moves it


@pytest.mark.parametrize("kind", ["walk_in", "booking"])
@pytest.mark.parametrize(
    "text",
    ["Can you confirm whether this charger is compatible?", "Can you explain how the owner approves a walk-in?", "Can I cancel an existing walk-in?", "Can you explain the booking fee?"],
)
async def test_an_informational_question_changes_nothing(chat, kind, text):
    world = chat()
    cid, a = await propose(world, kind)
    before = await core(world, a["id"])
    said = await reply(world, cid, text)
    # How to cancel is fixed wording with no model call; the others reach the model.
    assert bool(world.llm.requests) is ("cancel" not in text)
    assert said and said != typed_reply_text({"kind": kind, "status": "proposed"})
    assert await core(world, a["id"]) == before and writes(world) == 0


def test_the_capabilities_text_explains_the_owners_step():
    assert "owner then has to accept it and choose the charger" in TEMPLATES["CAPABILITIES"]


# ---------- asking how a request is going is answered from its real state ----------


async def ask(world, cid, noun="walk-in request"):
    return await reply(world, cid, f"What happened to my {noun}?")


async def test_the_status_of_a_waiting_walk_in(chat):
    world = chat()
    cid, _ = await propose(world)
    assert await ask(world, cid) == status_text({"kind": "walk_in", "status": "proposed"})


async def test_the_status_of_a_sent_walk_in_claims_no_acceptance(chat):
    world = chat()
    cid, a = await propose(world)
    assert (await approve_walk_in(world, cid, a["id"])).json()["data"]["action"]["status"] == "succeeded"
    calls = world.evspot_calls()
    said = await ask(world, cid)
    assert said == status_text({"kind": "walk_in", "status": "succeeded", "walkInStatus": "requested"})
    assert "owner still has to accept it" in said
    assert not any(f"{verb} {what}" in said.lower() for verb in ("has", "was", "been") for what in ("accepted", "allocated", "started"))
    assert world.evspot_calls() == calls and world.llm.requests == []


async def test_the_status_of_an_unknown_walk_in(chat):
    world, cid, a = await unknown_walk_in(chat)
    calls = world.evspot_calls()
    said = await ask(world, cid)
    assert said == status_text({"kind": "walk_in", "status": "outcome_unknown"})
    assert not {"failed", "again", "another", "retry"} & set(said.lower().replace(".", " ").split()) and "wasn't sent" not in said
    assert world.evspot_calls() == calls and (await world.row(a["id"]))["status"] == "outcome_unknown"


async def test_the_status_of_rejected_expired_and_stale(build, chat):
    world = chat()
    cid, a = await propose(world)
    await world.walk_in_decision("reject", cid, a["id"], {})
    assert await ask(world, cid) == status_text({"kind": "walk_in", "status": "rejected"})

    _, b = await propose(world, cid=cid)
    await world.past_deadline(b["id"])
    assert await ask(world, cid) == status_text({"kind": "walk_in", "status": "expired"})

    # Stale: the price changed since it was shown, found when the driver approves.
    def dearer(_c, ids, *_):
        return {**availability_for(ids), "stations": [avail_of(S3, "Fort Kochi Fast", 2100, "available", [(60, True, "free")])]}

    cid, c = await propose(world)  # proposed with the original price
    changed = build(walk_ins=True, llm=ScriptedLlm(), reads=Api(charger_availability=AsyncMock(side_effect=dearer)))
    await approve_walk_in(changed, cid, c["id"])
    assert (await world.row(c["id"]))["status"] == "stale"
    assert await ask(changed, cid) == status_text({"kind": "walk_in", "status": "stale"})


async def test_a_rejected_booking_is_never_called_a_walk_in(chat):
    world = chat()
    cid, a = await propose(world, "booking")
    await world.reject(cid, a["id"])
    said = await ask(world, cid, "booking")
    assert said == status_text({"kind": "booking", "status": "rejected"}) and "walk" not in said.lower()


async def test_another_drivers_conversation_has_no_request_to_report(chat):
    world = chat()
    await propose(world)
    other = await world.new_conversation(OTHER_DRIVER_ID)
    assert await reply(world, other, "What happened to my walk-in request?", OTHER_DRIVER_ID) != status_text({"kind": "walk_in", "status": "proposed"})
    assert world.llm.requests
