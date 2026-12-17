import hashlib
import re

import pytest
from pydantic import ValidationError

from src.modules.action.rules.booking_params import parse_booking_params
from src.modules.action.rules.walk_in_params import canonical_walk_in_params, parse_walk_in_params, walk_in_canonical_json, walk_in_params_hash

STATION, CAR = "665f1c2a9b1e4a0012345678", "664a0b1c2d3e4f5a6b7c8d9e"
VALID = {"stationId": STATION, "carId": CAR}
# Written out independently of the implementation: the canonical form and its sha256.
GOLDEN_JSON = f'{{"carId":"{CAR}","stationId":"{STATION}"}}'
GOLDEN_HASH = "4fff6f3eb631bc56b26d0a5404a94102d6b92c226517e0c127d5c1be7e249cec"


def test_accepts_a_station_and_a_car():
    assert parse_walk_in_params(VALID) == (VALID, GOLDEN_HASH)


@pytest.mark.parametrize(
    "value",
    [
        {"carId": CAR},
        {"stationId": STATION},
        {},
        {**VALID, "stationId": "Marine Drive Hub"},
        {**VALID, "carId": "../cars"},
        {**VALID, "stationId": STATION[1:]},
        {**VALID, "carId": 12},
        None,
        STATION,
        # Strict: nothing a walk-in does not have, and nothing that could name a different driver.
        {**VALID, "driverId": "664a0b1c2d3e4f5a6b7c8d00"},
        {**VALID, "userId": "664a0b1c2d3e4f5a6b7c8d00"},
        {**VALID, "chargerIndex": 0},
        {**VALID, "startsAt": "2026-12-11T04:30:00.000Z"},
        {**VALID, "slotDate": "2026-12-11"},
        {**VALID, "socCurrent": 20, "socTarget": 80},
        {**VALID, "bookingFeePaise": 3000},
        {**VALID, "tariffPaisePerKwh": 1200},
        {**VALID, "approved": True},
    ],
)
def test_refuses(value):
    with pytest.raises(ValidationError):
        parse_walk_in_params(value)


def test_the_hash_is_pinned():
    assert walk_in_canonical_json(VALID) == GOLDEN_JSON
    assert hashlib.sha256(GOLDEN_JSON.encode()).hexdigest() == GOLDEN_HASH == walk_in_params_hash(VALID)
    assert re.fullmatch("[a-f0-9]{64}", GOLDEN_HASH)


@pytest.mark.parametrize(
    "value",
    [
        {"carId": CAR, "stationId": STATION},
        {"stationId": STATION.upper(), "carId": CAR},
        {"stationId": STATION, "carId": CAR.upper()},
        {"carId": CAR.upper(), "stationId": STATION.upper()},
    ],
)
def test_the_same_logical_request_is_the_same_hash(value):
    assert parse_walk_in_params(value) == (VALID, GOLDEN_HASH)
    assert canonical_walk_in_params(value) == VALID


def test_the_hash_changes_with_station_and_car():
    values = [VALID, {**VALID, "stationId": STATION[:-1] + "9"}, {**VALID, "carId": CAR[:-1] + "f"}, {"stationId": CAR, "carId": STATION}]
    assert len({walk_in_params_hash(v) for v in values}) == 4


def test_never_the_hash_of_a_booking_for_the_same_station_and_car():
    booking = {**VALID, "chargerIndex": 0, "startsAt": "2026-12-11T04:30:00.000Z", "slotDate": "2026-12-11", "socCurrent": 20, "socTarget": 80}
    assert parse_booking_params(booking)[1] != GOLDEN_HASH
