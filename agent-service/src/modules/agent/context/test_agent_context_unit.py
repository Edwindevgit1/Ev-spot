"""What the web app sends with a request."""

import pytest
from pydantic import ValidationError

from src.modules.agent.context.agent_context import AgentContext

ID = "64B0000000000000000000D2"


def parse(value):
    return AgentContext.model_validate(value).model_dump(exclude_unset=True)


def test_accepts_the_car_and_location_and_requires_nothing():
    assert parse({}) == {}
    assert parse({"selectedCarId": "64B0000000000000000000C1", "location": {"lat": 9.98, "lng": 76.28, "accuracyM": 12}}) == {
        "selectedCarId": "64b0000000000000000000c1",
        "location": {"lat": 9.98, "lng": 76.28, "accuracyM": 12},
    }


@pytest.mark.parametrize(
    "value",
    [
        {"userId": "64b000000000000000000001"},  # identity never comes from the request
        {"role": "admin"},
        {"selectedCarId": "my-car"},
        {"location": {"lat": 91, "lng": 0}},
        {"location": {"lat": 1, "lng": 1, "city": "Kochi"}},
        {"selectedStationId": ""},
        {"selectedStationId": "Marine Drive Hub"},
        {"selectedStationId": 7},
        {"selectedStationId": False},
    ],
)
def test_refuses(value):
    with pytest.raises(ValidationError):
        AgentContext.model_validate(value)


def test_selected_station_id_is_an_id_null_or_left_out():
    assert parse({"selectedStationId": ID}) == {"selectedStationId": ID.lower()}
    assert parse({"selectedStationId": None}) == {"selectedStationId": None}  # nothing selected
    assert "selectedStationId" not in parse({})  # no change
