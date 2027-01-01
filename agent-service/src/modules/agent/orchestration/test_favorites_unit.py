import copy
from types import SimpleNamespace

import pytest

from src.modules.agent.orchestration.intent import asks_for_favorites
from src.modules.agent.orchestration.orchestrator import Orchestrator, OrchestratorLimits
from src.modules.agent.tools.index import create_driver_tools
from src.shared.config.dependencies import READ_API
from src.test.fakes import CAR_ID, S1, S2, STATIONS, Api, AsyncMock, Log, ScriptedLlm
from src.test.turns import shown, turn


def favorites(*ids, saved=None):
    stations = [copy.deepcopy(STATIONS[i][0]["station"]) for i in ids]
    return AsyncMock(return_value={"stationIds": saved if saved is not None else list(ids), "stations": stations})


async def ask(text, api):
    # Only the calls the running app hands to the tools.
    reads = SimpleNamespace(**{name: getattr(api, name, None) for name in READ_API})
    for name in ("list_cars", "charger_availability", "driving_route", "nearby_stations", "favorite_stations"):
        assert name in READ_API
    agent = Orchestrator(ScriptedLlm(), create_driver_tools(reads, Log()), OrchestratorLimits(3, 4, 30_000), Log())
    context = {"selectedCarId": CAR_ID, "location": {"lat": 9.97, "lng": 76.28}}
    return await agent.run(turn(text, {"lastResults": shown()}, context=context))


async def test_only_the_favorites_are_listed_without_a_nearest_search_or_a_model_call():
    api = Api(favorite_stations=favorites(S2))
    r = await ask("share my favorite stations", api)
    assert [s["stationId"] for s in r.cards[0]["stations"]] == [S2] and r.cards[0]["favoritesOnly"] is True
    assert "Your favorite stations" in r.text
    assert [x["stationId"] for x in r.state["lastResults"]] == [S2]
    assert api.nearby_stations.await_count == 0 and r.meta["llmCalls"] == 0


async def test_no_favorites_is_said_and_nothing_else_is_offered():
    api = Api()
    r = await ask("show my favourites", api)
    assert r.cards[0]["stations"] == [] and "no favorite stations yet" in r.text
    assert api.nearby_stations.await_count == 0


async def test_a_saved_station_that_cannot_be_booked_is_counted():
    r = await ask("my saved stations", Api(favorite_stations=favorites(S1, saved=[S1, S2])))
    assert "1 saved station cannot be booked right now." in r.text


async def test_changing_favorites_is_left_to_the_app():
    api = Api()
    r = await ask("add the station to my favorites", api)
    assert "can't change your favorites" in r.text and api.calls() == 0


@pytest.mark.parametrize("text", ["hare my favoriate stations list", "my favourites", "show favrit stations", "fav chargers"])
def test_favorites_are_recognised_however_they_are_spelt(text):
    assert asks_for_favorites(text)


@pytest.mark.parametrize("text", ["do me a favor", "what is in my favour", "find the nearest station"])
def test_other_words_are_not_taken_for_favorites(text):
    assert not asks_for_favorites(text)
