"""
What differs between action kinds, and nothing else: the shape of `params` and of `result`. States, transitions, the claim,
expiry, rejection and the live-action slot are the same for every kind. Pure: no I/O.
"""

from datetime import datetime
from typing import Any, Literal

from pydantic import Field

from src.shared.middlewares.validate_middleware import Int, ObjectIdStr, Strict

from .booking_params import params_hash as booking_params_hash
from .booking_params import parse_booking_params
from .walk_in_params import parse_walk_in_params, walk_in_params_hash


class BookingResult(Strict):
    """The EV Spot booking a booking action made, by reference only."""

    bookingId: str = Field(min_length=1)
    reference: str = None  # type: ignore[assignment]
    bookingStatus: str = None  # type: ignore[assignment]
    bookedAt: datetime = None  # type: ignore[assignment]
    bookingFeePaise: float = None  # type: ignore[assignment]
    # The station's decision after the booking was made, read from EV Spot once and kept.
    ownerDecision: Literal["station_rejected", "station_cancelled"] = None  # type: ignore[assignment]
    ownerReason: str = Field(None, max_length=300)  # type: ignore[assignment]
    refundedPaise: Int = Field(None, ge=0)  # type: ignore[assignment]


class WalkInResult(Strict):
    """The EV Spot walk-in a walk-in action made: its id and the status EV Spot reported (not inferred here)."""

    walkInId: ObjectIdStr
    walkInStatus: str = Field(min_length=1, max_length=40)
    requestedAt: datetime = None  # type: ignore[assignment]


def parse_action_params(kind: str, value: Any) -> tuple[dict[str, Any], str]:
    """Validates untrusted params for a kind (strict) and returns them canonical, with their hash."""
    return parse_walk_in_params(value) if kind == "walk_in" else parse_booking_params(value)


def hash_action_params(kind: str, params: dict[str, Any]) -> str:
    return walk_in_params_hash(params) if kind == "walk_in" else booking_params_hash(params)


def parse_action_result(kind: str, value: Any) -> None:
    (WalkInResult if kind == "walk_in" else BookingResult).model_validate(value)


def result_kind_of(result: dict[str, Any]) -> str:
    """Which kind a result belongs to, from the id it carries."""
    if "walkInId" in result:
        return "walk_in"
    if "bookingId" in result:
        return "booking"
    raise ValueError("An action result must carry a bookingId or a walkInId.")


def params_are_canonical_and_hashed(kind: str, params: Any, params_hash: str) -> bool:
    """Whether params are stored exactly as the canonical form of themselves, and match the hash."""
    try:
        canonical, hashed = parse_action_params(kind, params)
    except Exception:
        return False
    return all(params.get(k) == v and type(params.get(k)) is not bool for k, v in canonical.items()) and hashed == params_hash
