"""
One tool the model may ask for. Its arguments are a strict schema: only preferences and ids, never a user id, a price, a
distance or an availability claim. The model chooses; this code fetches and decides.

A result is {"ok": True, "data"} or {"ok": False, "error": {code, message, details?}}.
"""

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from pydantic import BaseModel


@dataclass
class ToolContext:
    """What a tool may use besides its arguments. Tools never take any of this from the model."""

    driver: Any
    request_id: str | None = None
    selected_car_id: str | None = None
    location: dict[str, float] | None = None
    declined_station_ids: list[str] | None = None
    # The driver asked about their favorite stations: a station search looks at those and no others.
    favorites_only: bool = False


@dataclass
class AgentTool:
    name: str
    description: str
    args: type[BaseModel]
    run: Callable[[Any, ToolContext], Awaitable[dict[str, Any]]]


def ok(data: Any) -> dict[str, Any]:
    return {"ok": True, "data": data}


def fail(code: str, message: str, details: Any = None) -> dict[str, Any]:
    error: dict[str, Any] = {"code": code, "message": message}
    if details is not None:
        error["details"] = details
    return {"ok": False, "error": error}


def json_schema(model: type[BaseModel]) -> dict[str, Any]:
    """The JSON Schema the model is given, from the same schema that validates its calls, without Pydantic's noise."""
    raw = model.model_json_schema()
    definitions = raw.pop("$defs", {})

    def tidy(node: Any) -> Any:
        if isinstance(node, list):
            return [tidy(x) for x in node]
        if not isinstance(node, dict):
            return node
        if "$ref" in node:
            node = {**definitions[node["$ref"].split("/")[-1]], **{k: v for k, v in node.items() if k != "$ref"}}
        out = {k: ({n: tidy(s) for n, s in v.items()} if k == "properties" else tidy(v)) for k, v in node.items() if k != "title"}
        if out.get("default", "") is None:
            del out["default"]
        return out

    schema = tidy(raw)
    schema.pop("description", None)
    return schema
