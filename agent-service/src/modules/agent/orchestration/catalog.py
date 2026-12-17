"""
The tools as the model sees them. Same names as the internal tools (tools/), but every station argument is a reference
("1", "2", ... or "selected"), never an id: the model cannot pick an arbitrary station. `to_internal` turns validated
model arguments into the internal tool's arguments, resolving references against this conversation's state only.
"""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, Field

from src.shared.middlewares.validate_middleware import Int, Strict

from ..tools.find_stations_tool import FindStationsArgs
from ..tools.types import json_schema
from .references import resolve_station_refs

_REF_HELP = 'A station: its number in the latest list shown to the driver (1, 2, 3 ...), or "selected" for the station selected on the map.'
# A number or "selected"; strict mode keeps "2" out (normalize_args fixes that, and records it).
Ref = Annotated[Int, Field(ge=1, le=20)] | Literal["selected"]


class _NoArgs(Strict):
    pass


class _Stations1(Strict):
    stations: list[Ref] = Field(min_length=1, max_length=5, description=_REF_HELP)


class _Stations2(Strict):
    stations: list[Ref] = Field(min_length=2, max_length=5, description=_REF_HELP)


class _Slots(Strict):
    station: Ref = Field(description=_REF_HELP)
    date: str = Field(pattern=r"^(today|tomorrow|[0-9]{4}-[0-9]{2}-[0-9]{2})$", description='"today", "tomorrow" or YYYY-MM-DD.')
    charger: Int = Field(None, ge=1, le=21, description="Charger number as shown to the driver: C1 is 1.")  # type: ignore[assignment]


@dataclass
class ModelTool:
    name: str
    description: str
    schema: type[BaseModel]
    normalization: dict[str, list[str]]
    # Model arguments (already validated) -> {"ok": True, "args"} or {"ok": False, "clarification"}.
    to_internal: Callable[[dict[str, Any], dict[str, Any], datetime], dict[str, Any]]


def _resolved(refs: list[Any], state: dict[str, Any], now: datetime, minimum: int = 1) -> dict[str, Any]:
    r = resolve_station_refs(refs, state, now, minimum)
    return {"ok": True, "args": {"stationIds": [s["stationId"] for s in r["stations"]]}} if r["ok"] else r


def _slots_internal(args: dict[str, Any], state: dict[str, Any], now: datetime) -> dict[str, Any]:
    r = resolve_station_refs([args["station"]], state, now)
    if not r["ok"]:
        return r
    internal = {"stationId": r["stations"][0]["stationId"], "date": args["date"]}
    if args.get("charger") is not None:
        internal["chargerIndex"] = args["charger"] - 1
    return {"ok": True, "args": internal}


MODEL_TOOLS = [
    ModelTool("get_selected_vehicle", "Get the driver's selected car: nickname, connector type and battery size. No arguments.", _NoArgs, {}, lambda a, s, n: {"ok": True, "args": {}}),
    ModelTool(
        "find_compatible_stations",
        "Find, search or list charging stations that fit the driver's car. Use it for any request for stations: nearest, cheapest or fastest (sortBy), with a free charger now (onlyLikelyAvailable: true), within a distance (maxDistanceKm), above a charger power (minPowerKw), or how many to show (limit, 1-5). Leave out anything the driver did not ask for.",
        FindStationsArgs,
        {
            "numbers": ["maxDistanceKm", "minPowerKw", "limit"],
            "booleans": ["onlyLikelyAvailable"],
            "zeroMeansUnset": ["maxDistanceKm", "minPowerKw", "limit"],
            "optional": ["sortBy", "onlyLikelyAvailable", "maxDistanceKm", "minPowerKw", "limit"],
        },
        lambda a, s, n: {"ok": True, "args": a},
    ),
    ModelTool(
        "get_charger_availability",
        "Check the chargers of 1 to 5 stations ALREADY in the latest list (by number) or the selected station. Not for finding stations: use find_compatible_stations for that.",
        _Stations1,
        {"arrays": ["stations"], "refs": ["stations"]},
        lambda a, s, n: _resolved(a["stations"], s, n),
    ),
    ModelTool(
        "get_booking_slots",
        'Free one-hour booking slots on a day at one station ALREADY in the latest list (by number) or the selected station. date: "today", "tomorrow" or YYYY-MM-DD. charger: a charger number (C1 = 1). Does not book.',
        _Slots,
        {"refs": ["station"], "numbers": ["charger"], "optional": ["charger"], "days": ["date"]},
        _slots_internal,
    ),
    ModelTool(
        "compare_stations",
        "Compare 2 to 5 stations ALREADY in the latest list (by number) or the selected station, side by side.",
        _Stations2,
        {"arrays": ["stations"], "refs": ["stations"]},
        lambda a, s, n: _resolved(a["stations"], s, n, 2),
    ),
]


def model_tool_by_name(name: Any) -> ModelTool | None:
    return next((t for t in MODEL_TOOLS if t.name == name), None)


def model_tool_definitions() -> list[dict[str, Any]]:
    """What the model is given: JSON Schema generated from the same strict schemas that validate its calls."""
    return [{"name": t.name, "description": t.description, "parameters": json_schema(t.schema)} for t in MODEL_TOOLS]
