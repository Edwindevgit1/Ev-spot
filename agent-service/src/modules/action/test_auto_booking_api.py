"""A message that names a date and a time books the slot, with no Approve step. Everything else must book nothing."""

import copy
from datetime import UTC, date, datetime

import pytest

from src.modules.agent.orchestration.booking_time import asks_something_else, read_date, read_time, without_when
from src.modules.agent.orchestration.prompt import state_message
from src.test.action_fixtures import build, database, evspot, world  # noqa: F401
from src.test.action_world import say
from src.test.fakes import S1, S2, STATIONS, ScriptedLlm, says

DATABASE = "evspot_agent_auto_booking_test"
TODAY = date(2026, 12, 10)


@pytest.mark.parametrize(
    "text,day",
    [
        ("tomorrow at 5pm", "2026-12-11"),
        ("today 17:00", "2026-12-10"),
        ("on 3rd January", "2027-01-03"),
        ("Dec 12", "2026-12-12"),
        ("2026-12-15", "2026-12-15"),
        ("at 5pm", None),
        ("31 February", None),
    ],
)
def test_the_date_is_read(text, day):
    assert read_date(text, TODAY) == day


@pytest.mark.parametrize(
    "text,minute",
    [
        ("5pm", 1020),
        ("at 5:00 p.m.", 1020),
        ("17:00", 1020),
        ("at 6 in the evening", 1080),
        ("at 5", "unclear"),
        ("after 5pm", None),
        ("between 4 and 6 pm", None),
        ("5pm or 6pm", None),
        ("tomorrow", None),
    ],
)
def test_the_time_is_read(text, minute):
    assert read_time(text) == minute


@pytest.mark.parametrize("text", ["don't book tomorrow at 5pm", "cancel my booking for tomorrow at 5pm", "show my bookings for today at 5pm"])
def test_some_messages_never_book(text):
    assert asks_something_else(text)


def test_a_date_is_not_a_station_number():
    assert "3rd" not in without_when("book on 3rd January at 5pm")


@pytest.fixture
def chat(build):
    return lambda: build(llm=ScriptedLlm(*[says("Here you go.")] * 6))


async def send(world, cid, text, selected=True):
    res = await say(world, cid, text, **({"selectedStationId": S1} if selected else {}))
    assert res.status_code == 200, res.text
    return res.json()["data"]["assistantMessage"]["text"]


# The fake charger is free at 3 pm and 4 pm India time on this day.
BOOK = "book 2026-12-11 at 3pm"


async def test_a_date_and_time_books_at_once_without_battery_levels(chat):
    world = chat()
    cid = await world.new_conversation()
    said = await send(world, cid, BOOK)
    assert "BKG-00000001" in said and "₹30" in said
    sent = world.bookings.create_booking.await_args.args[1]
    assert sent["startsAt"] == "2026-12-11T09:30:00.000Z" and "socCurrent" not in sent and "socTarget" not in sent
    assert world.llm.requests == []


async def test_without_a_station_it_asks_and_books_when_told(chat):
    world = chat()
    cid = await world.new_conversation()
    assert "Which station" in await send(world, cid, BOOK, selected=False)
    assert world.bookings.create_booking.await_count == 0
    await send(world, cid, "what amenities are there?")
    assert world.bookings.create_booking.await_count == 0
    assert "BKG-00000001" in await send(world, cid, "that one")
    assert world.bookings.create_booking.await_count == 1


@pytest.mark.parametrize("text", ["don't book 2026-12-11 at 3pm", "slots after 3pm on 2026-12-11", "book 2026-12-11 at 3", "book 2026-12-11 at 3:30pm", "book 2026-12-11 at 11pm", "book at 3pm"])
async def test_these_book_nothing(chat, text):
    world = chat()
    cid = await world.new_conversation()
    await send(world, cid, text)
    assert world.bookings.create_booking.await_count == 0


def test_the_model_is_told_the_date_so_it_does_not_guess_the_year():
    state = {"lastResults": []}
    said = state_message(state, {"hasCar": True, "hasLocation": True}, datetime(2026, 12, 27, 4, 40, tzinfo=UTC))
    assert "Today is Sunday 2026-12-27" in said


@pytest.mark.parametrize("text", ["5 januwary at 5pm", "at 5 janurary at 5 pm", "january 5 at 5pm"])
def test_a_misspelt_month_and_an_at_before_the_date_still_read(text):
    assert read_date(text, TODAY) == "2027-01-05" and read_time(text) == 17 * 60


async def test_with_no_station_it_lists_the_nearest_and_books_the_number_chosen(chat):
    world = chat()
    cid = await world.new_conversation()
    res = await say(world, cid, BOOK, location={"lat": 9.97, "lng": 76.28})
    reply = res.json()["data"]["assistantMessage"]
    assert "1. " in reply["text"] and reply["cards"]
    assert world.bookings.create_booking.await_count == 0
    await send(world, cid, "1", selected=False)
    assert world.bookings.create_booking.await_count == 1


@pytest.mark.parametrize("text,minute", [("at 5 pm", 1020), ("tomorrow at 10 a.m.", 600), ("at 6 p.m", 1080)])
def test_am_or_pm_may_be_written_apart_from_the_hour(text, minute):
    assert read_time(text) == minute


async def test_a_station_named_before_any_list_is_the_one_booked(chat):
    world = chat()
    world.reads.map_stations.return_value = [{"id": S1, "name": "Station 3"}]
    cid = await world.new_conversation()
    assert "BKG-00000001" in await send(world, cid, f"{BOOK} in the station 3", selected=False)
    assert world.bookings.create_booking.await_args.args[1]["stationId"] == S1


async def test_a_favorite_is_asked_for_from_the_saved_list_not_the_nearest_or_selected_one(chat):
    world = chat()
    station = copy.deepcopy(STATIONS[S2][0]["station"])
    world.reads.favorite_stations.return_value = {"stationIds": [S2], "stations": [station]}
    cid = await world.new_conversation()
    res = await say(world, cid, f"{BOOK} at my favorite station", selectedStationId=S1, location={"lat": 9.97, "lng": 76.28})
    reply = res.json()["data"]["assistantMessage"]
    assert f"your favorites that fit your car:\n1. {station['name']}\nReply" in reply["text"]
    assert world.bookings.create_booking.await_count == 0
    await send(world, cid, "1", selected=False)
    assert world.bookings.create_booking.await_args.args[1]["stationId"] == S2
