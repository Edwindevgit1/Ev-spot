"""
The trace a request belongs to (W3C Trace Context), sent on with every call it causes. The service mesh's proxies record the
calls; only the service itself knows which incoming request an outgoing one belongs to.
"""

from collections.abc import Mapping
from contextvars import ContextVar

_NAMES = ("x-request-id", "traceparent", "tracestate")
_trace: ContextVar[Mapping[str, str] | None] = ContextVar("trace", default=None)


def remember_trace(headers: Mapping[str, str]) -> None:
    """For the rest of this request's task, and the tasks it starts."""
    _trace.set({name: headers[name] for name in _NAMES if name in headers})


def trace_headers() -> Mapping[str, str]:
    return _trace.get() or {}


def trace_fields() -> dict[str, str]:
    """What a log line says about the request it belongs to: its id, and the trace the proxies record."""
    headers = trace_headers()
    fields = {"requestId": headers["x-request-id"]} if "x-request-id" in headers else {}
    parts = headers.get("traceparent", "").split("-")
    return {**fields, "traceId": parts[1]} if len(parts) > 1 else fields
