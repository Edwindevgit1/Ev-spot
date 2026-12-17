import re

import pytest
from pydantic import ValidationError

from src.modules.action.rules.booking_params import canonical_json, params_hash, parse_booking_params

BASE = {
    "stationId": "665f1c2a9b1e4a0012345678",
    "carId": "664a0b1c2d3e4f5a6b7c8d9e",
    "chargerIndex": 1,
    "startsAt": "2026-12-11T04:30:00.000Z",
    "slotDate": "2026-12-11",
    "socCurrent": 20,
    "socTarget": 80,
}
MISSING = object()


def test_accepts_a_valid_request_with_its_hash():
    params, hashed = parse_booking_params(BASE)
    assert params == BASE and re.fullmatch("[a-f0-9]{64}", hashed)


@pytest.mark.parametrize(
    "change",
    [
        {"stationId": "station-1"},
        {"carId": "665f1c2a9b1e4a001234567"},
        {"chargerIndex": -1},
        {"chargerIndex": 21},
        {"chargerIndex": 1.5},
        {"startsAt": "2026-12-11T04:30:00"},
        {"startsAt": "tomorrow 10am"},
        {"slotDate": "11/12/2026"},
        {"socCurrent": 100},
        {"socCurrent": -1},
        {"socTarget": 101},
        {"socCurrent": 50, "socTarget": 50},
        {"socCurrent": 60, "socTarget": 40},
        {"slotDate": MISSING},
        {"pricePaise": 1},  # no price or user id can ride along
        {"driverId": "665f1c2a9b1e4a0012345678"},
    ],
)
def test_refuses(change):
    with pytest.raises(ValidationError):
        parse_booking_params({k: v for k, v in {**BASE, **change}.items() if v is not MISSING})


def hashed(**change):
    return parse_booking_params({**BASE, **change})[1]


def test_the_hash_is_pinned():
    # A change to the canonical form would silently invalidate every stored proposal's hash.
    assert canonical_json(BASE) == (
        '{"carId":"664a0b1c2d3e4f5a6b7c8d9e","chargerIndex":1,"slotDate":"2026-12-11","socCurrent":20,"socTarget":80,"startsAt":"2026-12-11T04:30:00.000Z","stationId":"665f1c2a9b1e4a0012345678"}'
    )
    assert params_hash(BASE) == "081fb949496f7ca40e7799ce85544d2aa508ed50a23070fc35bfd29e956c6c82"


def test_the_hash_ignores_key_order_id_case_and_how_the_instant_is_written():
    assert parse_booking_params(dict(reversed(BASE.items())))[1] == hashed()
    assert hashed(stationId=BASE["stationId"].upper(), carId=BASE["carId"].upper()) == hashed()
    assert hashed(startsAt="2026-12-11T10:00:00+05:30") == hashed()
    assert hashed(startsAt="2026-12-11T04:30:00Z") == hashed()


@pytest.mark.parametrize(
    "change",
    [
        {"stationId": "665f1c2a9b1e4a0012345679"},
        {"carId": "664a0b1c2d3e4f5a6b7c8d9f"},
        {"chargerIndex": 2},
        {"startsAt": "2026-12-11T05:30:00.000Z"},
        {"slotDate": "2026-12-12"},
        {"socCurrent": 21},
        {"socTarget": 81},
    ],
)
def test_the_hash_changes_with_every_field(change):
    assert hashed(**change) != hashed()
