import pytest

from src.modules.agent.orchestration.intent import classify_message, radius_request
from src.modules.agent.orchestration.test_favorites_unit import ask
from src.test.fakes import S1, Api


@pytest.mark.parametrize(
    "text, km",
    [
        ("check that with 700km radius", 700),
        ("can you check within 700km distance", 700),
        ("600km radius", 600),
        ("show the stations within 600 km", 600),
    ],
)
def test_a_distance_request_is_recognised(text, km):
    assert classify_message(text) == "task" and radius_request(text) == km


@pytest.mark.parametrize("text", ["cheapest charger within 50 km", "I drove 40 km today", "within 9000 km", "hello"])
def test_other_messages_are_left_alone(text):
    assert radius_request(text) is None


async def test_the_asked_distance_is_searched_without_a_model_call():
    api = Api()
    r = await ask("can you check within 700km distance", api)
    assert r.meta["llmCalls"] == 0 and "within 700 km" in r.text
    assert S1 in [s["stationId"] for s in r.cards[0]["stations"]]
