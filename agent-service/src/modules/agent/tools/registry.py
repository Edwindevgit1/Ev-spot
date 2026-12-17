"""
The explicit allowlist of tools, and the only way to run one. Every call is checked before anything happens: the name must
be a registered tool and the arguments must pass its strict schema. Failures come back as results, never as exceptions.
"""

import json
from typing import Any

from pydantic import ValidationError

from src.modules.evspot.errors import EvSpotApiError, EvSpotUnavailableError
from src.shared.utils.logger import ILogger

from .types import AgentTool, ToolContext, fail, json_schema


class ToolRegistry:
    def __init__(self, tools: list[AgentTool], logger: ILogger):
        self._logger = logger
        self._tools: dict[str, AgentTool] = {}
        for t in tools:
            if t.name in self._tools:
                raise ValueError(f"Duplicate tool name: {t.name}")
            self._tools[t.name] = t

    def names(self) -> list[str]:
        return list(self._tools)

    def definitions(self) -> list[dict[str, Any]]:
        return [{"name": t.name, "description": t.description, "parameters": json_schema(t.args)} for t in self._tools.values()]

    async def execute(self, name: Any, raw_args: Any, ctx: ToolContext) -> dict[str, Any]:
        tool = self._tools.get(name) if isinstance(name, str) else None
        if tool is None:
            return fail("UNKNOWN_TOOL", "That tool does not exist.", {"available": self.names()})
        value = {} if raw_args is None else raw_args
        if isinstance(value, str):
            try:
                value = {} if value.strip() == "" else json.loads(value)
            except ValueError:
                return fail("INVALID_ARGUMENTS", "The arguments are not valid JSON.")
        try:
            parsed = tool.args.model_validate(value)
        except ValidationError as e:
            issues = [{"path": ".".join(map(str, i["loc"])), "message": i["msg"]} for i in e.errors()]
            return fail("INVALID_ARGUMENTS", "The arguments do not match the tool.", {"issues": issues})
        try:
            return await tool.run(parsed, ctx)
        except Exception as e:
            return self._to_failure(tool.name, e, ctx.request_id)

    def _to_failure(self, tool: str, e: Exception, request_id: str | None) -> dict[str, Any]:
        """The EV Spot server's refusals keep its own code and message, which are written for drivers."""
        if isinstance(e, EvSpotApiError):
            if e.status == 401:
                return fail("SESSION_EXPIRED", "Your session has expired. Please sign in again.")
            if e.status == 404:
                return fail("NOT_FOUND", str(e), {"evspotCode": e.code})
            if e.status == 429:
                return fail("RATE_LIMITED", str(e))
            return fail("REJECTED_BY_EVSPOT", str(e), {"status": e.status, "evspotCode": e.code})
        if isinstance(e, EvSpotUnavailableError):
            self._logger.warn("EV Spot unavailable during a tool call", {"tool": tool, "reason": e.reason, "requestId": request_id})
            return fail("EVSPOT_UNAVAILABLE", "EV Spot is not reachable right now. Please try again shortly.")
        self._logger.error("Tool failed unexpectedly", {"tool": tool, "err": e, "requestId": request_id})
        return fail("INTERNAL", "Something went wrong. Please try again.")
