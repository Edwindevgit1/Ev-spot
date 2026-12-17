"""
Fixed-window limits, counted in this process's memory. That is right for one instance; with several, use a shared store
(e.g. Redis) with the same keys.
"""

import ipaddress
import math
import time

from src.shared.constants.error_codes import ERROR_CODES
from src.shared.constants.messages import COMMON_MESSAGES
from src.shared.constants.status_code import StatusCode
from src.shared.errors.app_error import AppError


def ip_key(address: str) -> str:
    """An IPv6 client is counted by its /56: one client holds many addresses."""
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return address
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped:
            return str(ip.ipv4_mapped)
        return str(ipaddress.ip_network(f"{ip}/56", strict=False))
    return address


class RateLimiter:
    def __init__(self, limit: int, window_ms: int, enabled: bool):
        self.limit = limit
        self.window = window_ms / 1000
        self.enabled = enabled
        self._hits: dict[str, tuple[float, int]] = {}
        self._swept = time.monotonic()

    def hit(self, key: str, headers: dict[str, str]) -> None:
        """Counts one request, sets the RateLimit headers, and raises 429 over the limit."""
        if not self.enabled:
            return
        now = time.monotonic()
        if now - self._swept > self.window:
            self._hits = {k: v for k, v in self._hits.items() if now - v[0] < self.window}
            self._swept = now
        start, count = self._hits.get(key, (now, 0))
        if now - start >= self.window:
            start, count = now, 0
        count += 1
        self._hits[key] = (start, count)
        reset = max(0, math.ceil(start + self.window - now))
        headers["ratelimit-policy"] = f"{self.limit};w={int(self.window)}"
        headers["ratelimit"] = f"limit={self.limit}, remaining={max(0, self.limit - count)}, reset={reset}"
        if count > self.limit:
            headers["retry-after"] = str(reset)
            raise AppError(COMMON_MESSAGES.RATE_LIMITED, StatusCode.TOO_MANY_REQUESTS, ERROR_CODES.RATE_LIMITED)
