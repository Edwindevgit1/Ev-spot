from collections.abc import Awaitable, Callable
from typing import Any, Protocol

# One dependency check, given its timeout in ms. Raises a ReadinessFailure (with a safe detail) or anything else
# (reported as "unreachable").
Probe = Callable[[int], Awaitable[str | None]]


class ReadinessFailure(Exception):
    pass


class IReadinessService(Protocol):
    async def check(self) -> dict[str, Any]:
        """{"ready": bool, "checks": {name: {"status": "up" | "down", "latencyMs", "detail"?}}}"""
        ...
