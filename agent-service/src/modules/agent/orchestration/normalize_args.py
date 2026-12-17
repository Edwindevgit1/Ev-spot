"""
Fixes for model formatting mistakes, applied before strict validation. Only mistakes whose meaning is unambiguous are
fixed, each is recorded, and the result is still validated by the tool's strict schema.

Fixed: a number or boolean written as text; an optional filter sent as 0, null or "" where 0 cannot be valid; a list
written as text or a single value where a list is expected; a station reference written as text or in another case.
Never fixed: anything that would need a guess.

A spec is a dict of field lists: numbers, booleans, arrays, zeroMeansUnset, optional, refs, days.
"""

import json
from typing import Any

from src.shared.utils.js import num, rx

_NUMERIC = rx(r"^\s*-?\d+(\.\d+)?\s*$", "")
_INTEGER_TEXT = rx(r"^\s*\d+\s*$", "")
_DAY = rx(r"^(today|tomorrow)$")


def _show(v: Any) -> str:
    return json.dumps(v, separators=(",", ":"), ensure_ascii=False)


def _loads(text: str) -> Any:
    def reject(_: str) -> Any:
        raise ValueError("not JSON")

    return json.loads(text, parse_constant=reject)


def _parse_list_string(s: str) -> list[Any] | None:
    """ "[1, 2]" or "['1','2']" -> a list. Only strings that are clearly a bracketed list."""
    t = s.strip()
    if not t.startswith("[") or not t.endswith("]"):
        return None
    for candidate in (t, t.replace("'", '"')):
        try:
            v = _loads(candidate)
        except ValueError:
            continue
        if isinstance(v, list):
            return v
    return None


def _is_ref_text(v: str) -> bool:
    return bool(_INTEGER_TEXT.search(v)) or v.strip().lower() == "selected"


def _normalize_ref(v: Any) -> tuple[Any, bool]:
    if isinstance(v, str):
        if _INTEGER_TEXT.search(v):
            return int(v.strip()), True
        if v.strip().lower() == "selected" and v != "selected":
            return "selected", True
    return v, False


def normalize_args(raw: Any, spec: dict[str, list[str]]) -> dict[str, Any]:
    """{"ok": True, "args", "applied"} or {"ok": False, "message"}."""
    value = {} if raw is None else raw
    applied: list[str] = []
    if isinstance(value, str):
        t = value.strip()
        if t == "":
            value = {}
        else:
            try:
                value = _loads(t)
                applied.append("arguments: parsed from JSON text")
            except ValueError:
                return {"ok": False, "message": "The arguments are not valid JSON."}
    if not isinstance(value, dict):
        return {"ok": False, "message": "The arguments must be a JSON object."}
    args: dict[str, Any] = dict(value)

    for key in spec.get("optional", []):
        if key in args and (args[key] is None or args[key] == ""):
            applied.append(f"{key}: {_show(args[key])} removed (not set)")
            del args[key]
    for key in spec.get("numbers", []):
        v = args.get(key)
        if isinstance(v, str) and _NUMERIC.search(v):
            parsed = float(v)
            args[key] = int(parsed) if parsed.is_integer() else parsed
            applied.append(f"{key}: {_show(v)} read as {num(args[key])}")
    for key in spec.get("booleans", []):
        v = args.get(key)
        if v in ("true", "false"):
            args[key] = v == "true"
            applied.append(f"{key}: {_show(v)} read as {num(args[key])}")
    for key in spec.get("zeroMeansUnset", []):
        v = args.get(key)
        if isinstance(v, (int, float)) and not isinstance(v, bool) and v == 0:
            applied.append(f"{key}: 0 removed (means no limit)")
            del args[key]
    for key in spec.get("days", []):
        v = args.get(key)
        if isinstance(v, str) and _DAY.search(v.strip()) and v != v.strip().lower():
            args[key] = v.strip().lower()
            applied.append(f"{key}: {_show(v)} read as {_show(args[key])}")
    for key in spec.get("arrays", []):
        v = args.get(key)
        if isinstance(v, str):
            parsed_list = _parse_list_string(v)
            if parsed_list is not None:
                args[key] = parsed_list
                applied.append(f"{key}: list parsed from text")
            elif key in spec.get("refs", []) and _is_ref_text(v):
                args[key] = [v]
                applied.append(f"{key}: single value wrapped in a list")
        elif isinstance(v, (int, float)) and not isinstance(v, bool):
            args[key] = [v]
            applied.append(f"{key}: single value wrapped in a list")
    for key in spec.get("refs", []):
        if key not in args:
            continue
        v = args[key]
        if isinstance(v, list):
            out = [_normalize_ref(x) for x in v]
            if any(changed for _, changed in out):
                args[key] = [x for x, _ in out]
                applied.append(f"{key}: references read as {_show(args[key])}")
        else:
            fixed, changed = _normalize_ref(v)
            if changed:
                args[key] = fixed
                applied.append(f"{key}: reference read as {_show(fixed)}")
    return {"ok": True, "args": args, "applied": applied}
