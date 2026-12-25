"""
Structured logs. Session cookies and tokens are the driver's credentials and must never reach a log line.
Readable lines in development; one JSON object per line elsewhere.
"""

import json
import logging
import sys
import traceback
from typing import Any, Protocol

from src.shared.utils.js import iso, now_utc
from src.shared.utils.trace_context import trace_fields

_REDACT = {"token", "accessToken", "refreshToken", "cookie", "authorization"}
_LEVELS = {"fatal": 50, "error": 40, "warn": 30, "info": 20, "debug": 10, "trace": 5, "silent": 100}


class ILogger(Protocol):
    def info(self, message: str, data: Any = None) -> None: ...
    def warn(self, message: str, data: Any = None) -> None: ...
    def error(self, message: str, data: Any = None) -> None: ...


def _redact(value: Any, depth: int = 0) -> Any:
    if isinstance(value, BaseException):
        return {"type": type(value).__name__, "message": str(value), "stack": "".join(traceback.format_exception(value))}
    if isinstance(value, dict) and depth < 4:
        return {k: "[redacted]" if k in _REDACT else _redact(v, depth + 1) for k, v in value.items()}
    return value


def _fields(data: Any) -> dict[str, Any]:
    if data is None:
        return {}
    if isinstance(data, BaseException):
        return {"err": data}
    return data if isinstance(data, dict) else {"data": data}


class StructuredLogger:
    def __init__(self) -> None:
        self._level = _LEVELS["info"]
        self._pretty = True

    def configure(self, level: str, environment: str) -> None:
        self._level = _LEVELS[level]
        self._pretty = environment == "development"
        logging.getLogger().setLevel(logging.WARNING)

    def _write(self, level: str, message: str, data: Any) -> None:
        if _LEVELS[level] < self._level:
            return
        fields = {**trace_fields(), **_redact(_fields(data))}
        if self._pretty:
            line = f"[{iso(now_utc())}] {level.upper()}: {message}"
            if fields:
                line += " " + json.dumps(fields, default=str)
        else:
            line = json.dumps({"level": level, "time": iso(now_utc()), "service": "ev-spot-agent", **fields, "msg": message}, default=str)
        print(line, file=sys.stdout, flush=True)

    def info(self, message: str, data: Any = None) -> None:
        self._write("info", message, data)

    def warn(self, message: str, data: Any = None) -> None:
        self._write("warn", message, data)

    def error(self, message: str, data: Any = None) -> None:
        self._write("error", message, data)


Logger = StructuredLogger()
