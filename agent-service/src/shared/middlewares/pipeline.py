"""One driver route and what a handler is given. app.py runs the steps: guards, the route's own limit, validation, handler."""

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from pydantic import BaseModel
from starlette.responses import Response

from .rate_limit_middleware import RateLimiter


@dataclass
class Context:
    driver: Any
    request_id: str
    valid: Any = None  # the validated request, when the route has a schema


@dataclass(frozen=True)
class Route:
    method: str
    path: str  # relative to where the router is mounted; "{name}" is a parameter
    handler: Callable[[Context], Awaitable[Response]]
    schema: type[BaseModel] | None = None
    limiter: RateLimiter | None = None


Router = list[Route]
