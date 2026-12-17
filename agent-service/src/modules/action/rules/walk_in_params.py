"""
The walk-in request a driver is asked to approve: this station, with this car, now. Immutable once the proposal exists.
Nothing else belongs here: a walk-in has no slot, charger, battery levels, fee or tariff when it is asked for, and who the
driver is comes from the verified session, never from params.
"""

import hashlib
import json
from typing import Any

from src.shared.middlewares.validate_middleware import ObjectIdStr, Strict


class WalkInParams(Strict):
    stationId: ObjectIdStr
    carId: ObjectIdStr  # the driver's selected car, as the verified driver context supplied it


def canonical_walk_in_params(p: dict[str, Any]) -> dict[str, Any]:
    return {"stationId": p["stationId"].lower(), "carId": p["carId"].lower()}


def walk_in_canonical_json(p: dict[str, Any]) -> str:
    c = canonical_walk_in_params(p)
    return json.dumps({"carId": c["carId"], "stationId": c["stationId"]}, separators=(",", ":"))


def walk_in_params_hash(p: dict[str, Any]) -> str:
    return hashlib.sha256(walk_in_canonical_json(p).encode()).hexdigest()


def parse_walk_in_params(value: Any) -> tuple[dict[str, Any], str]:
    params = canonical_walk_in_params(WalkInParams.model_validate(value).model_dump())
    return params, walk_in_params_hash(params)
