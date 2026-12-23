"""
The agent service's FastAPI app. Built from its dependencies so tests can run it with fakes.

There is no CORS middleware on purpose: the browser reaches this service only through the web app's own origin
(/api/agent, through the API gateway), the same way it reaches the EV Spot API. The
interactive docs are off: the service answers its own routes and nothing else.
"""

import json
from dataclasses import dataclass
from typing import Annotated, Any
from urllib.parse import parse_qs

from fastapi import APIRouter, Depends, FastAPI, Request
from starlette.exceptions import HTTPException
from starlette.requests import ClientDisconnect
from starlette.responses import Response
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from src.modules.action.routes.action_route import create_action_router
from src.modules.auth.middlewares.authenticate_driver import authenticate_driver
from src.modules.auth.routes.session_route import create_session_router
from src.modules.conversation.routes.conversation_route import create_conversation_router
from src.modules.health.routes.health_route import create_health_router
from src.shared.config.trust_proxy import client_address
from src.shared.constants.error_codes import ERROR_CODES
from src.shared.constants.messages import COMMON_MESSAGES
from src.shared.constants.routes import ROUTES
from src.shared.constants.status_code import StatusCode
from src.shared.errors.app_error import AppError
from src.shared.middlewares.error_middleware import error_response
from src.shared.middlewares.pipeline import Context, Route, Router
from src.shared.middlewares.rate_limit_middleware import RateLimiter, ip_key
from src.shared.middlewares.request_id_middleware import request_id_from
from src.shared.middlewares.validate_middleware import validate
from src.shared.utils.trace_context import remember_trace


@dataclass
class AppDependencies:
    driver_auth: Any
    conversations: Any
    readiness: Any
    turns_per_minute: int
    trust_proxy: int | list[str]  # a hop count or the proxies' addresses (TRUST_PROXY). None in development
    rate_limits: bool  # off in tests unless a test turns them on
    # Booking and walk-in proposals and approvals. Optional so apps built for tests need not provide them.
    proposals: Any = None
    approvals: Any = None
    walk_in_proposals: Any = None
    walk_in_approvals: Any = None


# Per address, in front of authentication: bounds how often one address can make this service ask the EV Spot API.
_AUTH_ATTEMPTS_PER_MINUTE = 120
# Per signed-in driver.
_DRIVER_REQUESTS_PER_MINUTE = 60
_PROPOSALS_PER_MINUTE = 20
_APPROVALS_PER_MINUTE = 10

_BODY_LIMIT = 16 * 1024
_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]
# The fixed words of the routes. They match whatever their case; ids are left as sent.
_LITERALS = {"health", "ready", "session", "conversations", "messages", "select-station", "booking-proposals", "walk-in-proposals", "actions", "walk-in-actions", "approve", "reject"}

_SECURITY_HEADERS = {
    "content-security-policy": "default-src 'self';base-uri 'self';font-src 'self' https: data:;form-action 'self';frame-ancestors 'self';img-src 'self' data:;object-src 'none';script-src 'self';script-src-attr 'none';style-src 'self' https: 'unsafe-inline';upgrade-insecure-requests",
    "cross-origin-opener-policy": "same-origin",
    "cross-origin-resource-policy": "same-origin",
    "origin-agent-cluster": "?1",
    "referrer-policy": "no-referrer",
    "strict-transport-security": "max-age=31536000; includeSubDomains",
    "x-content-type-options": "nosniff",
    "x-dns-prefetch-control": "off",
    "x-download-options": "noopen",
    "x-frame-options": "SAMEORIGIN",
    "x-permitted-cross-domain-policies": "none",
    "x-xss-protection": "0",
}


def _not_found() -> AppError:
    return AppError(COMMON_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND)


def _bad_json(message: str = COMMON_MESSAGES.BAD_JSON, status: int = StatusCode.BAD_REQUEST) -> AppError:
    return AppError(message, status, ERROR_CODES.BAD_JSON)


async def _read_json(request: Request) -> Any:
    """The JSON body, or None when the request has none or is not JSON. At most 16 kb."""
    headers = request.headers
    if "content-length" not in headers and "transfer-encoding" not in headers:
        return None
    if headers.get("content-type", "").split(";")[0].strip().lower() != "application/json":
        return None
    raw = bytearray()
    async for chunk in request.stream():
        raw += chunk
        if len(raw) > _BODY_LIMIT:
            raise _bad_json(COMMON_MESSAGES.TOO_LARGE, 413)
    if not raw:
        return {}

    def refuse(_: str) -> None:
        raise ValueError("not JSON")

    try:
        text = raw.decode("utf-8-sig")
        if text.lstrip()[:1] not in ("{", "["):
            raise ValueError("not an object or array")
        return json.loads(text, parse_constant=refuse)
    except (ValueError, RecursionError):
        raise _bad_json() from None


def _normalised(path: str) -> str:
    """Route words in lower case and no trailing slash."""
    parts = [p.lower() if p.lower() in _LITERALS else p for p in path.split("/") if p]
    return "/" + "/".join(parts)


class _Envelope:
    """
    What every request gets, whatever its route: security headers, a request id, the parsed JSON body, and the one place
    where a failure becomes a response.
    """

    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        request = Request(scope, receive)
        request_id = request_id_from(request.headers.get("x-request-id"))
        remember_trace(request.headers)
        headers: dict[str, str] = {**_SECURITY_HEADERS, "x-request-id": request_id}
        started = False

        async def send_with_headers(message: Message) -> None:
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
                extra = [(k.encode("latin-1"), v.encode("latin-1")) for k, v in headers.items()]
                message = {**message, "headers": [*message.get("headers", []), *extra]}
            await send(message)

        try:
            body = await _read_json(request)
            routed = {
                **scope,
                # A new scope: the server still knows a HEAD request was one and sends no body.
                "method": "GET" if scope["method"] == "HEAD" else scope["method"],
                "path": _normalised(scope["path"]),
                "agent": {"request_id": request_id, "body": body, "headers": headers},
            }
            await self.app(routed, receive, send_with_headers)
        except ClientDisconnect:
            return
        except Exception as error:
            if started:
                raise
            await error_response(error, request_id)(scope, receive, send_with_headers)


def _guards(deps: AppDependencies, ip_limit: RateLimiter, driver_limit: RateLimiter) -> Any:
    """Every driver route: cap per address, verify the driver with the EV Spot API, then cap per driver."""

    async def guard(request: Request) -> Context:
        agent = request.scope["agent"]
        peer = request.client.host if request.client else ""
        address = client_address(deps.trust_proxy, peer, ",".join(request.headers.getlist("x-forwarded-for")))
        ip_limit.hit(ip_key(address), agent["headers"])
        driver = await authenticate_driver(deps.driver_auth, request.headers, agent["request_id"])
        driver_limit.hit(f"driver:{driver.user_id}", agent["headers"])
        return Context(driver, agent["request_id"])

    return guard


def _endpoint(route: Route, guard: Any) -> Any:
    async def endpoint(request: Request, ctx: Annotated[Context, Depends(guard)]) -> Response:
        agent = request.scope["agent"]
        if route.limiter:
            route.limiter.hit(f"driver:{ctx.driver.user_id}", agent["headers"])
        if route.schema:
            query = parse_qs(request.scope["query_string"].decode("latin-1"), keep_blank_values=True)
            envelope: dict[str, Any] = {"params": dict(request.path_params), "query": {k: v[0] if len(v) == 1 else v for k, v in query.items()}}
            if agent["body"] is not None:
                envelope["body"] = agent["body"]
            ctx.valid = validate(route.schema, envelope)
        return await route.handler(ctx)

    return endpoint


def _mount(prefix: str, routes: Router, guard: Any) -> APIRouter:
    router = APIRouter()
    for route in routes:
        path = prefix + (route.path.rstrip("/") if route.path != "/" else "")
        router.add_api_route(path, _endpoint(route, guard), methods=[route.method], response_model=None)

    async def unknown(_: Annotated[Context, Depends(guard)]) -> Response:
        raise _not_found()

    # Anything else under a driver route is guarded first: a stranger learns nothing about what exists.
    router.add_api_route(prefix, unknown, methods=_METHODS, response_model=None)
    router.add_api_route(prefix + "/{rest:path}", unknown, methods=_METHODS, response_model=None)
    return router


def create_app(deps: AppDependencies) -> FastAPI:
    app = FastAPI(title="EV Spot agent service", docs_url=None, redoc_url=None, openapi_url=None, redirect_slashes=False)

    def limiter(limit: int) -> RateLimiter:
        return RateLimiter(limit, 60_000, deps.rate_limits)

    for path, handler in create_health_router(deps.readiness).items():
        app.add_api_route(path, handler, methods=["GET"], response_model=None)

    guard = _guards(deps, limiter(_AUTH_ATTEMPTS_PER_MINUTE), limiter(_DRIVER_REQUESTS_PER_MINUTE))
    conversation_routes = create_conversation_router(deps.conversations, limiter(deps.turns_per_minute))
    if deps.proposals:
        conversation_routes += create_action_router(deps.proposals, deps.approvals, limiter(_PROPOSALS_PER_MINUTE), limiter(_APPROVALS_PER_MINUTE), deps.walk_in_proposals, deps.walk_in_approvals)
    # Every driver route is mounted here, behind the same guards, for every method. Only PUBLIC_ROUTES are left open.
    app.include_router(_mount(ROUTES.SESSION, create_session_router(), guard))
    app.include_router(_mount(ROUTES.CONVERSATIONS, conversation_routes, guard))

    async def no_route(request: Request, error: Exception) -> Response:
        # A path or method nothing answers. The one error the framework raises itself; all others reach _Envelope.
        return error_response(_not_found(), request.scope["agent"]["request_id"])

    app.add_exception_handler(HTTPException, no_route)
    app.add_middleware(_Envelope)
    return app
