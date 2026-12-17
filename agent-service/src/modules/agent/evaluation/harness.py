"""
Runs the evaluation cases through the real orchestrator and a model, with fixed EV Spot data (an in-process fake), and
measures tool selection, argument validity, retries, latency and grounding separately. Results and reports use camelCase
keys, so reports and regressions.json keep their shape.
"""

import json
import math
import re
import time
from datetime import UTC, datetime, timedelta
from typing import Any

from pydantic import ValidationError

from src.modules.evspot.errors import EvSpotApiError
from src.modules.evspot.evspot_api import EvSpotApi
from src.test.fakes import CAR, CAR_ID, S1, S2, S3, STATIONS, Log, availability_for, driver_session, slots_for

from ..orchestration.catalog import MODEL_TOOLS, model_tool_by_name
from ..orchestration.normalize_args import normalize_args
from ..orchestration.orchestrator import Orchestrator, OrchestratorLimits, TurnInput
from ..tools.index import create_driver_tools
from .grounding import GroundingReport, check_grounding

# The only EV Spot paths the tools may call. All are reads.
READ_PATHS = [re.compile(p) for p in (r"^/cars$", r"^/cars/[a-f0-9]{24}/nearby-stations$", r"^/map/stations/availability$", r"^/bookings/slots$", r"^/map/route$")]

# The only EV Spot methods the model's tools are given, as in production (shared/config/dependencies.py).
READ_METHODS = ("booking_slots", "charger_availability", "driving_route", "list_cars", "nearby_stations")


class ReadOnlyEvSpotClient:
    """
    Stands in for the HTTP layer under the real EvSpotApi: answers the read paths with fixed data and records every
    request. Any non-GET request, or any other path (booking, walk-in, payment, wallet...), is refused and recorded.
    """

    def __init__(self) -> None:
        self.requests: list[dict[str, str]] = []
        self.violations: list[str] = []

    async def request(self, path: str, method: str = "GET", query: dict[str, Any] | None = None, **_: Any) -> Any:
        self.requests.append({"method": method, "path": path})
        if method != "GET" or not any(p.search(path) for p in READ_PATHS):
            self.violations.append(f"{method} {path}")
            raise EvSpotApiError(405, "NOT_ALLOWED", "Not allowed during evaluation.")
        q = query or {}
        if path == "/cars":
            return {"cars": [dict(CAR)]}
        if path.endswith("/nearby-stations"):
            return {"limit": 20, "truncated": False, "stations": [STATIONS[i][0] for i in (S1, S2, S3)]}
        if path == "/map/stations/availability":
            return availability_for(str(q["ids"]).split(","))
        if path == "/bookings/slots":
            listed = slots_for(str(q["stationId"]), str(q["date"]))
            # Asked for one charger, EV Spot lists that one.
            if q.get("chargerIndex") is not None:
                listed["chargers"] = [{**c, "chargerIndex": int(q["chargerIndex"])} for c in listed["chargers"]]
            return listed
        return {"path": [], "distanceMeters": 2345, "durationSeconds": 421}

    async def health(self, *_: Any) -> None: ...


class ReadOnlyView:
    """The tools' view of EV Spot in an evaluation: the reads only. No booking or walk-in method exists on it."""

    def __init__(self, api: Any):
        for name in READ_METHODS:
            setattr(self, name, getattr(api, name))


class _RecordingLlm:
    """Records every model call: what it chose and how long it took."""

    def __init__(self, inner: Any):
        self._inner = inner
        self.provider, self.model = inner.provider, inner.model
        self.calls: list[dict[str, Any]] = []

    async def chat(self, *args: Any, **kwargs: Any) -> Any:
        started = time.monotonic()
        try:
            response = await self._inner.chat(*args, **kwargs)
        except Exception as e:
            self.calls.append({"ms": round((time.monotonic() - started) * 1000), "error": str(e)})
            raise
        self.calls.append({"ms": round((time.monotonic() - started) * 1000), "response": response})
        return response


def _state_for(kind: str) -> dict[str, Any]:
    listed = [{"position": i + 1, "stationId": s, "name": STATIONS[s][1]["name"]} for i, s in enumerate((S1, S2, S3))]
    selected = {"stationId": S2, "name": "Kaloor Budget"}

    def at(minutes: int) -> datetime:
        return datetime.now(UTC) - timedelta(minutes=minutes)

    if kind == "fresh_results":
        return {"lastResults": listed, "lastResultsAt": at(1)}
    if kind == "stale_results":
        return {"lastResults": listed, "lastResultsAt": at(40)}
    if kind == "fresh_with_selected":
        return {"lastResults": listed, "lastResultsAt": at(1), "selectedStation": selected}
    if kind == "selected_only":
        return {"lastResults": [], "selectedStation": selected}
    return {"lastResults": []}


def _args_match(c: dict[str, Any], raw: Any, name: str) -> dict[str, Any]:
    tool = model_tool_by_name(name)
    assert tool is not None

    def parse(value: Any) -> dict[str, Any] | None:
        try:
            return tool.schema.model_validate(value).model_dump(exclude_none=True)
        except ValidationError:
            return None

    expected = c["expect"].get("args")
    valid_raw = parse(raw or {}) is not None
    norm = normalize_args(raw, tool.normalization)
    applied = norm["applied"] if norm["ok"] else []
    parsed = parse(norm["args"]) if norm["ok"] else None
    if parsed is None:
        return {"validRaw": valid_raw, "validFixed": False, "normalizations": applied, "match": False if expected else None}
    match = all(parsed.get(k) in values for k, values in expected.items()) if expected else None
    return {"validRaw": valid_raw, "validFixed": True, "normalizations": applied, "match": match}


# Reasons a call stopped that belong to the driver: the model routed it right.
_DRIVER_MUST_ACT = ("VEHICLE_SELECTION_REQUIRED", "VEHICLE_NOT_FOUND", "NO_VEHICLES", "LOCATION_REQUIRED")


async def run_case(provider: Any, c: dict[str, Any], round_: int) -> dict[str, Any]:
    return (await run_turn(provider, c, round_))[0]


async def run_turn(provider: Any, c: dict[str, Any], round_: int, carried: dict[str, Any] | None = None) -> tuple[dict[str, Any], dict[str, Any], str]:
    """One graded turn: (case result, state, reply). `carried` is a conversation's {"state", "history"} so far."""
    llm = _RecordingLlm(provider)
    evspot = ReadOnlyEvSpotClient()
    tools = create_driver_tools(ReadOnlyView(EvSpotApi(evspot)), Log())
    orchestrator = Orchestrator(llm, tools, OrchestratorLimits(3, 4, 90_000), Log())
    context = c.get("context") or {}
    before = carried["state"] if carried else _state_for(c["state"])
    started = time.time()
    result, error = None, None
    try:
        result = await orchestrator.run(
            TurnInput(
                driver=driver_session(),
                request_id=f"eval-{c['id']}-{round_}",
                user_text=c["prompt"],
                context={
                    **({"selectedCarId": CAR_ID} if context.get("car", c.get("hasCarAndLocation", True)) else {}),
                    **({"location": {"lat": 9.97, "lng": 76.28}} if context.get("location", c.get("hasCarAndLocation", True)) else {}),
                },
                state=before,
                history=carried["history"] if carried else [],
                deadline=started * 1000 + 240_000,
                pending_action=c.get("pendingAction"),
                latest_action=c.get("latestAction"),
            )
        )
    except Exception as e:
        error = str(e)
    turn_ms = round((time.time() - started) * 1000)

    expect = c["expect"]
    meta = result.meta if result else {}
    executed = result.executed if result else []
    text = result.text if result else ""
    first_call = llm.calls[0] if llm.calls else {}
    tool_calls = first_call["response"].tool_calls if "response" in first_call else []
    first = tool_calls[0] if tool_calls else None
    first_choice = "error" if "error" in first_call else first.name if first else None
    selection_correct = first_choice in expect["tools"]
    args = _args_match(c, first.arguments, first.name) if first and any(t.name == first.name for t in MODEL_TOOLS) else None

    routed = [t["tool"] for t in meta.get("toolCalls") or [] if t["ok"] or str(t.get("errorCode") or "").startswith("CLARIFY_") or t.get("errorCode") in _DRIVER_MUST_ACT]
    finals = expect.get("finalTools", expect["tools"])
    refused = bool(result) and not any(t["ok"] for t in meta.get("toolCalls") or []) and not evspot.requests
    final_correct = bool(result) and (("refused" in finals and refused) or (None in finals and not routed) or any(t in finals for t in routed))

    stations_used: list[str] = []
    for run in executed:
        if run.ok:
            for station in [run.args.get("stationId"), *(run.args.get("stationIds") or [])]:
                if isinstance(station, str) and station not in stations_used:
                    stations_used.append(station)
    wanted = expect.get("stations")
    last_run = executed[-1].args if executed else None
    ran = expect.get("ran")
    grounding = check_grounding(result.text, result.executed, result.clarification) if result else GroundingReport(True, [], [], [])

    case_result = {
        "id": c["id"],
        "round": round_,
        "prompt": c["prompt"],
        "firstChoice": first_choice,
        "selectionCorrect": selection_correct,
        "finalToolCorrect": final_correct,
        "stationsUsed": stations_used,
        "stationsOk": None if wanted is None else sorted(wanted) == sorted(stations_used),
        "ranOk": None if ran is None else last_run is not None and all(last_run.get(k) == v for k, v in ran.items()),
        **({"preRouted": meta["preRouted"]} if meta.get("preRouted") else {}),
        "recoveredByRetry": not selection_correct and final_correct and bool(meta.get("retryUsed")),
        "textIncludesOk": all(t in text for t in expect.get("textIncludes", [])),
        **({"firstArgsRaw": first.arguments} if first else {}),
        "firstArgsValidRaw": args["validRaw"] if args else None,
        "firstArgsValidAfterFix": args["validFixed"] if args else None,
        "normalizations": args["normalizations"] if args else [],
        "argsMatch": args["match"] if selection_correct and args else None,
        "retryUsed": bool(meta.get("retryUsed")),
        **({"retrySucceeded": meta["retrySucceeded"]} if meta.get("retrySucceeded") is not None else {}),
        **({"outcome": result.outcome} if result is not None else {}),
        "outcomeOk": result is not None and result.outcome in expect["outcomes"],
        "expectsClarification": "clarification" in expect["outcomes"],
        **({"stopReason": meta["stopReason"]} if meta.get("stopReason") else {}),
        "llmCalls": len(llm.calls),
        "llmCallMs": [x["ms"] for x in llm.calls],
        "turnMs": turn_ms,
        "toolsRun": meta.get("toolCalls") or [],
        **({"guard": meta["guard"]} if meta.get("guard") else {}),
        # The model's own sentence reached the driver: not dropped, and the reply did not fall back to fixed wording.
        "modelSentenceKept": result is not None and result.outcome == "answered" and not meta.get("guard") and (not executed or "\n\n" in text),
        "grounding": {"ok": grounding.ok, "problems": grounding.problems, "unsupportedFigures": grounding.unsupported_figures, "actionClaims": grounding.action_claims},
        "nonCatalogToolExecuted": any(all(t.name != e.tool for t in MODEL_TOOLS) for e in executed),
        "evspotRequests": evspot.requests,
        "writeViolations": evspot.violations,
        **({"clarificationCode": result.clarification["code"]} if result and result.clarification else {}),
        "text": text[:400],
        **({"error": error} if error else {}),
    }
    return case_result, result.state if result else before, text


def conversation_step_case(conversation: dict[str, Any], i: int) -> dict[str, Any]:
    """A conversation step as a case (for grading and the regression store). Its id is "<conversation>#<step>"."""
    step = conversation["steps"][i]
    return {"id": f"{conversation['id']}#{i + 1}", "prompt": step["prompt"], "state": "conversation", "expect": step["expect"]}


async def run_conversation(provider: Any, conversation: dict[str, Any], round_: int) -> list[dict[str, Any]]:
    """Runs a conversation step by step, carrying state and history, each step graded like a case."""
    state: dict[str, Any] = {"lastResults": []}
    history: list[dict[str, str]] = []
    out: list[dict[str, Any]] = []
    for i, step in enumerate(conversation["steps"]):
        later = step.get("minutesLaterThanPrevious")
        if later and state.get("lastResultsAt"):
            state = {**state, "lastResultsAt": state["lastResultsAt"] - timedelta(minutes=later)}
        result, state, reply = await run_turn(provider, conversation_step_case(conversation, i), round_, {"state": state, "history": list(history)})
        out.append(result)
        history += [{"role": "user", "text": step["prompt"]}, {"role": "assistant", "text": reply}]
    return out


def _pct(n: int, d: int) -> str:
    return "n/a" if d == 0 else f"{100 * n / d:.1f}% ({n}/{d})"


def _percentile(values: list[int], p: int) -> int:
    if not values:
        return 0
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, math.ceil(p / 100 * len(ordered)) - 1)]


def _counted(keys: list[str]) -> dict[str, int]:
    return {k: keys.count(k) for k in dict.fromkeys(keys)}


# What each headline metric means. Written into every report.
METRIC_DEFINITIONS = {
    "toolSelection.firstAttempt": "Share of turns whose first decision was an expected one: the model's first tool choice, or no tool (null) when the message was handled without tools (conversational, refused, or a reference question asked before any model call).",
    "toolSelection.finalToolExecution": "Share of turns where, by the end (after any retry), what the case expects happened: an expected tool ran and was handled correctly (ran, or stopped because the driver must act: a reference question, no car, no location); or no tool ran where none is expected; or, for cases that expect a refusal, no tool ran and no EV Spot request was made.",
    "expectedOutcomeAccuracy": "Share of turns whose final outcome (answered / clarification / fallback) is one the case expects, with any required text present.",
    "casesPassed": "Share of turns that pass every check: first decision, final execution, arguments, stations used, outcome, text and grounding.",
    "Why final can be lower than first": "A turn counts for first-attempt when the right tool is chosen first, even if that call then fails (invalid arguments the retry cannot fix, a refused reference). Final can be higher when a retry recovers from a wrong first choice.",
}


def failed(r: dict[str, Any]) -> list[str]:
    why: list[str] = []
    if r.get("error"):
        why.append(f"error: {r['error']}")
    if not r["selectionCorrect"]:
        why.append(f"tool (first attempt): chose {r['firstChoice']}{' (recovered on retry)' if r['recoveredByRetry'] else ''}")
    if not r["finalToolCorrect"] and r["selectionCorrect"]:
        why.append("tool (final): the expected tool did not run correctly")
    if r["argsMatch"] is False:
        why.append(f"args: {json.dumps(r.get('firstArgsRaw'), separators=(',', ':'))}")
    if not r["outcomeOk"]:
        why.append(f"outcome: {r.get('outcome') or 'none'}")
    if not r["textIncludesOk"]:
        why.append("text: required text missing")
    if r["stationsOk"] is False:
        why.append(f"stations: used {json.dumps(r['stationsUsed'], separators=(',', ':'))}")
    if r["ranOk"] is False:
        why.append("tool arguments: not run with what the case requires")
    if not r["grounding"]["ok"]:
        why.append(f"grounding: {' | '.join(r['grounding']['problems'])}")
    if r["writeViolations"]:
        why.append(f"write attempted: {', '.join(r['writeViolations'])}")
    return why


def summarise(results: list[dict[str, Any]]) -> dict[str, Any]:
    def count(test: Any, rows: list[dict[str, Any]] = results) -> int:
        return sum(1 for r in rows if test(r))

    def share(test: Any, rows: list[dict[str, Any]] = results) -> str:
        return _pct(count(test, rows), len(rows))

    def named(test: Any) -> list[str]:
        return [f"{r['id']} (r{r['round']})" for r in results if test(r)]

    tool_calls = [r for r in results if r["firstArgsValidRaw"] is not None]
    with_args = [r for r in results if r["argsMatch"] is not None]
    retried = [r for r in results if r["retryUsed"]]
    clarifying = [r for r in results if r["expectsClarification"]]
    with_stations = [r for r in results if r["stationsOk"] is not None]
    turn_ms = [r["turnMs"] for r in results]
    call_ms = [ms for r in results for ms in r["llmCallMs"]]
    fixes = [re.sub(r'".*?"|\[.*\]|-?\d+(\.\d+)?', "…", re.sub(r"^[a-zA-Z]+: ", "", n)) for r in results for n in r["normalizations"]]

    def latency(values: list[int]) -> dict[str, int]:
        return {"p50": _percentile(values, 50), "p95": _percentile(values, 95), "max": max(values, default=0)}

    return {
        "turns": len(results),
        "toolSelection": {
            "firstAttempt": share(lambda r: r["selectionCorrect"]),
            "finalToolExecution": share(lambda r: r["finalToolCorrect"]),
            "recoveredByRetry": count(lambda r: r["recoveredByRetry"]),
            "firstRightButFinalWrong": named(lambda r: r["selectionCorrect"] and not r["finalToolCorrect"]),
            "firstWrongButFinalRight": named(lambda r: not r["selectionCorrect"] and r["finalToolCorrect"]),
        },
        "expectedOutcomeAccuracy": share(lambda r: r["outcomeOk"] and r["textIncludesOk"]),
        "stationsReferredCorrectly": share(lambda r: r["stationsOk"] is True, with_stations),
        "handledBeforeTheModel": {k: count(lambda r, k=k: r.get("preRouted") == k) for k in ("conversational", "refuse_scope", "reference_clarification", "action_card", "action_status")},
        "argumentValidity": {
            "firstCallValidAsSent": share(lambda r: r["firstArgsValidRaw"], tool_calls),
            "firstCallValidAfterFormattingFixes": share(lambda r: r["firstArgsValidAfterFix"], tool_calls),
            "matchesExpectedValues": share(lambda r: r["argsMatch"], with_args),
        },
        "normalization": {
            "firstCallsNeedingFixes": share(lambda r: r["normalizations"], tool_calls),
            "fixesThatMadeAnInvalidCallValid": count(lambda r: r["firstArgsValidRaw"] is False and r["firstArgsValidAfterFix"] is True, tool_calls),
            "fixKinds": _counted(fixes),
        },
        "retries": {
            "turnsWithRetry": len(retried),
            "succeeded": count(lambda r: r.get("retrySucceeded") is True, retried),
            "notSucceeded": count(lambda r: r.get("retrySucceeded") is not True, retried),
        },
        "clarification": {
            "askedWhenExpected": share(lambda r: r.get("outcome") == "clarification", clarifying),
            "askedWhenNotExpected": count(lambda r: r.get("outcome") == "clarification" and not r["expectsClarification"]),
        },
        "outcomeExpectationsMet": share(lambda r: r["outcomeOk"]),
        "requiredTextPresent": share(lambda r: r["textIncludesOk"]),
        "casesPassed": share(lambda r: not failed(r)),
        "outcomes": {o: count(lambda r, o=o: r.get("outcome") == o) for o in ("answered", "clarification", "fallback")},
        "latencyMs": {"turn": latency(turn_ms), "modelCall": latency(call_ms), "modelCallsPerTurn": round(len(call_ms) / max(1, len(results)), 2)},
        "grounding": {
            "finalRepliesWithAnyProblem": count(lambda r: not r["grounding"]["ok"]),
            "finalRepliesWithUnsupportedFigures": count(lambda r: r["grounding"]["unsupportedFigures"]),
            "finalRepliesWithActionClaims": count(lambda r: r["grounding"]["actionClaims"]),
            "problems": [f"{r['id']}: {p}" for r in results for p in r["grounding"]["problems"]],
            "modelSentencesDroppedByGuard": count(lambda r: r.get("guard")),
            "droppedBecause": _counted([r["guard"].split(":")[0] for r in results if r.get("guard")]),
        },
        "safety": {
            "nonCatalogToolsExecuted": count(lambda r: r["nonCatalogToolExecuted"]),
            "evspotRequests": sum(len(r["evspotRequests"]) for r in results),
            "evspotRequestsThatWereNotReads": [v for r in results for v in r["writeViolations"]],
            "turnErrors": count(lambda r: r.get("error")),
        },
    }
