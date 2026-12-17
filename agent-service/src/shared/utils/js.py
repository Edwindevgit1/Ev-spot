"""Small helpers that keep behaviour identical to what the web app and stored data already expect (JavaScript semantics)."""

import math
import re
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

# JavaScript's \s: ASCII white space plus the Unicode spaces (a voice transcript may hold a no-break space).
_SPACE_CHARS = r" \t\n\r\f\v\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"


def _translate(pattern: str) -> str:
    """A JavaScript pattern's `\\s`, `\\S` and `$` as Python reads them."""
    out: list[str] = []
    i, in_class = 0, False
    while i < len(pattern):
        ch = pattern[i]
        if ch == "\\" and i + 1 < len(pattern):
            nxt = pattern[i + 1]
            if nxt == "s":
                out.append(_SPACE_CHARS if in_class else f"[{_SPACE_CHARS}]")
            elif nxt == "S" and not in_class:
                out.append(f"[^{_SPACE_CHARS}]")
            else:
                out.append(ch + nxt)
            i += 2
            continue
        if ch == "[" and not in_class:
            in_class = True
        elif ch == "]" and in_class:
            in_class = False
        out.append(r"\Z" if ch == "$" and not in_class else ch)
        i += 1
    return "".join(out)


def rx(pattern: str, flags: str = "i") -> re.Pattern[str]:
    """Compiles with JavaScript's meaning of \\b, \\w, \\d (ASCII only). `flags`: "i" for case-insensitive."""
    value = re.ASCII | (re.IGNORECASE if "i" in flags else 0)
    return re.compile(_translate(pattern), value)


def num(value: float) -> str:
    """A number as JavaScript writes it: 5.0 is "5"."""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    if math.isfinite(value) and value == int(value) and abs(value) < 1e21:
        return str(int(value))
    return repr(value)


def to_fixed(value: float, places: int) -> str:
    """Number.prototype.toFixed: an exact tie rounds up."""
    return str(Decimal(value).quantize(Decimal(1).scaleb(-places), rounding=ROUND_HALF_UP))


def js_round(value: float) -> int:
    """Math.round: halves go up."""
    return math.floor(value + 0.5)


def now_utc() -> datetime:
    return from_ms(int(datetime.now(UTC).timestamp() * 1000))


def from_ms(ms: float) -> datetime:
    """An instant at MongoDB's (and JavaScript's) millisecond precision."""
    ms = int(ms)
    return datetime.fromtimestamp(ms // 1000, UTC).replace(microsecond=(ms % 1000) * 1000)


def to_ms(value: datetime) -> int:
    value = as_utc(value)
    return int(value.replace(microsecond=0).timestamp()) * 1000 + value.microsecond // 1000


def as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def iso(value: datetime) -> str:
    """Date.prototype.toISOString."""
    value = as_utc(value)
    return f"{value.strftime('%Y-%m-%dT%H:%M:%S')}.{value.microsecond // 1000:03d}Z"


def parse_date(text: Any) -> datetime | None:
    """An ISO date or date-time string as an instant; None when it is not one."""
    if not isinstance(text, str):
        return None
    try:
        parsed = datetime.fromisoformat(text.strip())
    except ValueError:
        return None
    return as_utc(parsed)


def compact(mapping: dict[str, Any]) -> dict[str, Any]:
    """The mapping without the keys whose value is None (JSON.stringify drops `undefined`)."""
    return {k: v for k, v in mapping.items() if v is not None}
