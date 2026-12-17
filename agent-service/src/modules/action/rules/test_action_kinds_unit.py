import pytest
from pydantic import ValidationError

from src.modules.action.rules.action_kinds import (
    BookingResult,
    WalkInResult,
    hash_action_params,
    params_are_canonical_and_hashed,
    parse_action_params,
    parse_action_result,
    result_kind_of,
)
from src.modules.action.rules.action_state import ACTION_KINDS
from src.modules.action.rules.booking_params import params_hash, parse_booking_params
from src.modules.action.rules.walk_in_params import parse_walk_in_params

STATION, CAR = "665f1c2a9b1e4a0012345678", "664a0b1c2d3e4f5a6b7c8d9e"
BOOKING = {"stationId": STATION, "carId": CAR, "chargerIndex": 1, "startsAt": "2026-12-11T04:30:00.000Z", "slotDate": "2026-12-11", "socCurrent": 20, "socTarget": 80}
WALK_IN = {"stationId": STATION, "carId": CAR}
BOOKING_HASH = parse_booking_params(BOOKING)[1]
WALK_IN_HASH = parse_walk_in_params(WALK_IN)[1]
BOOKING_RESULT = {"bookingId": "b1", "reference": "BKG-1", "bookingStatus": "pending", "bookingFeePaise": 3000}
WALK_IN_RESULT = {"walkInId": "64b0000000000000000000a1", "walkInStatus": "requested"}


def test_the_two_kinds():
    assert list(ACTION_KINDS) == ["booking", "walk_in"]


def test_each_kind_has_its_own_strict_params():
    assert parse_action_params("booking", BOOKING)[1] == BOOKING_HASH
    assert parse_action_params("walk_in", WALK_IN)[1] == WALK_IN_HASH
    for kind, params in (("booking", WALK_IN), ("walk_in", BOOKING)):
        with pytest.raises(ValidationError):
            parse_action_params(kind, params)


def test_booking_hashing_is_unchanged_by_the_second_kind():
    params = parse_booking_params(BOOKING)[0]
    assert hash_action_params("booking", params) == params_hash(params)
    assert parse_booking_params({**BOOKING, "stationId": STATION.upper(), "startsAt": "2026-12-11T10:00:00+05:30"})[1] == BOOKING_HASH


def test_the_two_results_are_different_strict_shapes():
    BookingResult.model_validate(BOOKING_RESULT)
    WalkInResult.model_validate(WALK_IN_RESULT)
    for model, value in (
        (BookingResult, WALK_IN_RESULT),
        (WalkInResult, BOOKING_RESULT),
        (WalkInResult, {**WALK_IN_RESULT, "bookingFeePaise": 0}),
        (WalkInResult, {**WALK_IN_RESULT, "walkInId": "not-an-id"}),
    ):
        with pytest.raises(ValidationError):
            model.model_validate(value)


def test_a_result_belongs_to_the_kind_of_its_id():
    assert (result_kind_of(BOOKING_RESULT), result_kind_of(WALK_IN_RESULT)) == ("booking", "walk_in")
    with pytest.raises(ValueError, match="bookingId or a walkInId"):
        result_kind_of({"reference": "x"})
    for kind, value in (("walk_in", BOOKING_RESULT), ("booking", WALK_IN_RESULT)):
        with pytest.raises(ValidationError):
            parse_action_result(kind, value)
    parse_action_result("walk_in", WALK_IN_RESULT)


def test_stored_params_are_canonical_and_hashed():
    for kind, value in (("booking", BOOKING), ("walk_in", WALK_IN)):
        params, hashed = parse_action_params(kind, value)
        assert params_are_canonical_and_hashed(kind, params, hashed)


@pytest.mark.parametrize(
    ("kind", "params", "hashed"),
    [
        ("walk_in", WALK_IN, "a" * 64),
        ("walk_in", WALK_IN, BOOKING_HASH),
        ("walk_in", {"stationId": STATION.upper(), "carId": CAR}, WALK_IN_HASH),
        ("walk_in", {**WALK_IN, "chargerIndex": 0}, WALK_IN_HASH),
        ("booking", WALK_IN, WALK_IN_HASH),
        ("booking", {**BOOKING, "startsAt": "2026-12-11T10:00:00+05:30"}, BOOKING_HASH),
        ("walk_in", None, WALK_IN_HASH),
    ],
)
def test_refuses_stored_params(kind, params, hashed):
    assert not params_are_canonical_and_hashed(kind, params, hashed)
