"""
What the driver was shown when the walk-in request was proposed: facts EV Spot's own read APIs gave for this station and
this car at `checkedAt`. A snapshot of what was approved, never an input to anything: the request that is sent is built
from the immutable params only.

Deliberately absent, because a walk-in has none of it when asked for: a charger (the owner picks it later), a slot, battery
levels, a fee, a wallet balance, an estimate. The charger list carries no id or index, so it can't be read as a choice.
"""

from datetime import datetime
from typing import Any, Literal

from pydantic import Field

from src.shared.middlewares.validate_middleware import Int, Strict


class _Counts(Strict):
    total: Int = Field(ge=0)
    recordedFree: Int = Field(ge=0)
    compatible: Int = Field(ge=0)
    recordedFreeCompatible: Int = Field(ge=0)


class _CompatibleCharger(Strict):
    connectorType: str = Field(min_length=1, max_length=20)
    powerKw: float = Field(None, ge=0)  # type: ignore[assignment]
    current: Literal["AC", "DC"]
    recordedOccupancy: Literal["free", "in_use", "reserved"]


class WalkInDisplay(Strict):
    stationName: str = Field(min_length=1, max_length=120)
    stationCode: str = Field(None, max_length=20)  # type: ignore[assignment]
    carLabel: str = Field(min_length=1, max_length=120)
    carConnectorType: str = Field(min_length=1, max_length=20)
    tariffPaisePerKwh: float = Field(ge=0)  # the station's listed price; what is paid is the exact energy delivered
    ownerReportedStatus: Literal["available", "busy", "offline"]  # set by hand by the owner; not checked against anything
    chargers: _Counts  # from EV Spot's records of sessions and bookings now. Not a live reading
    compatibleChargers: list[_CompatibleCharger] = Field(max_length=21)  # by connector only
    checkedAt: datetime


def parse_walk_in_display(value: Any) -> dict[str, Any]:
    WalkInDisplay.model_validate(value)
    return dict(value)  # validated; kept exactly as given
