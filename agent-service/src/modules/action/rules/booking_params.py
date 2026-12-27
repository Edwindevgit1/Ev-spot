"""
The booking a driver is asked to approve. Immutable once the proposal exists: approval executes these stored values, never
anything sent with the approval, and the driver's approval carries `paramsHash` so it can only approve exactly what was
shown. The bounds match the EV Spot API's own validation of POST /bookings (it re-checks everything).
"""

import hashlib
import json
from typing import Any

from pydantic import Field, ValidationInfo, field_validator

from src.shared.middlewares.validate_middleware import CalendarDate, Int, IsoDateTime, ObjectIdStr, Strict
from src.shared.utils.js import iso, parse_date


class BookingParams(Strict):
    stationId: ObjectIdStr
    carId: ObjectIdStr
    chargerIndex: Int = Field(ge=0, le=20)  # which charger of the station: the slot list is per charger
    startsAt: IsoDateTime  # the slot start, exactly as EV Spot listed it
    slotDate: CalendarDate  # taken from the slots response; the agent does no time-zone arithmetic of its own
    # Battery percent now and wanted, both from the driver, or neither: the station then enters them when charging starts.
    socCurrent: float | None = Field(None, ge=0, le=99)
    socTarget: float | None = Field(None, ge=0, le=100)

    @field_validator("socTarget")
    @classmethod
    def _above(cls, v: float | None, info: ValidationInfo) -> float | None:
        if v is not None and info.data.get("socCurrent") is not None and v <= info.data["socCurrent"]:
            raise ValueError("socTarget must be above socCurrent")
        return v


def _number(v: float) -> float | int:
    return int(v) if float(v).is_integer() else v


def canonical_params(p: dict[str, Any]) -> dict[str, Any]:
    """The one representation of a booking request: ids lower-cased, the slot start as a UTC ISO string, a fixed key order."""
    return {
        "stationId": p["stationId"].lower(),
        "carId": p["carId"].lower(),
        "chargerIndex": p["chargerIndex"],
        "startsAt": iso(parse_date(p["startsAt"])),  # type: ignore[arg-type]
        "slotDate": p["slotDate"],
        **({"socCurrent": _number(p["socCurrent"]), "socTarget": _number(p["socTarget"])} if p.get("socCurrent") is not None else {}),
    }


_KEY_ORDER = ("carId", "chargerIndex", "slotDate", "socCurrent", "socTarget", "startsAt", "stationId")


def canonical_json(p: dict[str, Any]) -> str:
    """Sorted keys, no whitespace. Independent of the order the input's keys came in."""
    c = canonical_params(p)
    return json.dumps({k: c[k] for k in _KEY_ORDER if k in c}, separators=(",", ":"), ensure_ascii=False)


def params_hash(p: dict[str, Any]) -> str:
    return hashlib.sha256(canonical_json(p).encode()).hexdigest()


def parse_booking_params(value: Any) -> tuple[dict[str, Any], str]:
    """Validates untrusted input and returns the canonical params with their hash. Raises ValidationError when invalid."""
    params = canonical_params(BookingParams.model_validate(value).model_dump())
    return params, params_hash(params)
