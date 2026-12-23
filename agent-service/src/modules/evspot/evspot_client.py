"""
HTTP client for the EV Spot services (user, station, booking, wallet), which answer in the same shape. Server-to-server: no CORS, no browser.
- Every call has a timeout, and one made during a chat turn also ends at the turn's deadline.
- Redirects are refused, so a relayed session cookie can never follow a redirect to another host.
- Every call carries the agent key. It grants nothing; the driver's own session still decides.
- Responses must have the EV Spot shape ({ success, message, data }); anything else counts as unavailable.
"""

import asyncio
from typing import Any
from urllib.parse import unquote

import httpx

from src.shared.constants.routes import AGENT_KEY_HEADER, BOOKING_SERVICE_PATHS, EVSPOT_ROUTES, WALLET_SERVICE_PATHS, is_station_path
from src.shared.utils.js import num, rx
from src.shared.utils.trace_context import trace_headers
from src.shared.utils.turn_deadline import turn_remaining

from .errors import EvSpotApiError, EvSpotUnavailableError

# Paths are fixed strings in this service's code, with ids encoded. This rejects anything that could change the target.
_SAFE_PATH = rx(r"^(?:\/[A-Za-z0-9._~%-]+)+\/?$", "")
_BAD_ESCAPE = rx(r"%(?![0-9a-f]{2})")


def _safe_segments(path: str) -> bool:
    """No segment is, once decoded, "." or ".." or holds a slash."""
    for seg in path.split("/")[1:]:
        if _BAD_ESCAPE.search(seg):
            return False
        try:
            decoded = unquote(seg, errors="strict")
        except UnicodeDecodeError:
            return False
        if decoded in (".", "..") or "/" in decoded or "\\" in decoded:
            return False
    return True


class EvSpotClient:
    def __init__(
        self,
        base_url: str,
        timeout_ms: int,
        agent_key: str | None = None,
        http: httpx.AsyncClient | None = None,
        booking_url: str | None = None,
        wallet_url: str | None = None,
        station_url: str | None = None,
    ):
        # The user service's paths, and any other without a service of its own below.
        self._base_url = base_url
        # Without one, every path goes to `base_url` (a gateway, or a client for one service only).
        self._booking_url = booking_url or base_url
        self._wallet_url = wallet_url or base_url
        self._station_url = station_url or base_url
        self._timeout_ms = timeout_ms
        self._agent_key = agent_key
        self._http = http or httpx.AsyncClient(follow_redirects=False, trust_env=False)

    async def close(self) -> None:
        await self._http.aclose()

    def _url_for(self, path: str) -> str:
        """Which service serves this path, as the gateway decides it."""
        for paths, url in ((BOOKING_SERVICE_PATHS, self._booking_url), (WALLET_SERVICE_PATHS, self._wallet_url)):
            if any(path == p or path.startswith(f"{p}/") for p in paths):
                return url
        return self._station_url if is_station_path(path) else self._base_url

    async def request(
        self,
        path: str,
        method: str = "GET",
        query: dict[str, Any] | None = None,
        body: Any = None,
        credentials: Any = None,
        request_id: str | None = None,
        timeout_ms: int | None = None,
    ) -> Any:
        """Calls one endpoint and returns its `data`. Raises EvSpotApiError (4xx) or EvSpotUnavailableError."""
        if not _SAFE_PATH.search(path) or not _safe_segments(path):
            raise ValueError(f"Unsafe EV Spot path: {path}")
        base_url = self._url_for(path)
        params = {k: v if isinstance(v, str) else num(v) for k, v in (query or {}).items() if v is not None}
        headers = {"accept": "application/json", "user-agent": "evspot-agent-service", **trace_headers()}
        if self._agent_key:
            headers[AGENT_KEY_HEADER] = self._agent_key
        if request_id:
            headers["x-request-id"] = request_id
        if credentials is not None:
            headers.update(credentials.headers())

        limit = (timeout_ms or self._timeout_ms) / 1000
        remaining = turn_remaining()
        if remaining is not None:
            limit = min(limit, remaining)
        if limit <= 0:
            raise EvSpotUnavailableError("timeout")
        try:
            # One bound on the whole exchange, not per socket read.
            async with asyncio.timeout(limit):
                res = await self._http.request(
                    method,
                    base_url + path,
                    params=params or None,
                    headers=headers,
                    timeout=limit,
                    follow_redirects=False,
                    **({"json": body} if body is not None else {}),
                )
        except (TimeoutError, httpx.TimeoutException):
            raise EvSpotUnavailableError("timeout") from None
        except httpx.HTTPError:
            raise EvSpotUnavailableError("network") from None
        if res.is_redirect:
            raise EvSpotUnavailableError("network")

        try:
            payload = res.json()
        except ValueError:
            payload = None
        if res.status_code >= 500:
            raise EvSpotUnavailableError("server_error", res.status_code)
        if not isinstance(payload, dict) or not isinstance(payload.get("success"), bool):
            raise EvSpotUnavailableError("bad_response", res.status_code)
        if not res.is_success or not payload["success"]:
            if 400 <= res.status_code < 500:
                message = payload.get("message")
                raise EvSpotApiError(res.status_code, payload.get("code"), message if isinstance(message, str) else "Request failed.")
            raise EvSpotUnavailableError("bad_response", res.status_code)
        return payload.get("data")

    async def health(self, timeout_ms: int | None = None) -> None:
        await self.request(EVSPOT_ROUTES.HEALTH, timeout_ms=timeout_ms)
