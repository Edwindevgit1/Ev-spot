"""
One driver turn, as a LangGraph state machine:

    route ──▶ END                      fixed wording (typed yes/no, refusals, how-to answers): no model, no EV Spot call
      ├─────▶ session_status ──▶ END   the driver's payment and charging status, read directly
      ├─────▶ slots_lookup ──▶ END     a follow-up about slots, read directly
      ├─────▶ conversational ──▶ END   one model call with no tools offered
      └─────▶ plan ──▶ agent ⇄ tools ──▶ compose ──▶ END

The model reads the message and picks tools; this code checks every call (allowlist, formatting fixes, strict schema,
references against this conversation only), runs the tools with the driver's own credentials, and returns their results to
the model. The model's final wording is used only if it carries no facts; the facts in the reply are always built from the
structured results. Every loop is bounded: model calls, tool calls, one retry, a repeated identical call, and the turn's
deadline. The graph has no checkpointer: what outlives a turn is the conversation state, stored by the conversation service.
"""

import copy
import json
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, TypedDict

from langgraph.graph import END, START, StateGraph
from pydantic import ValidationError

from src.modules.llm.interfaces.llm_provider import LlmError, LlmMessage, LlmToolCall
from src.shared.utils.js import from_ms, rx, to_ms
from src.shared.utils.logger import ILogger
from src.shared.utils.turn_deadline import before_deadline, with_turn_deadline

from ..tools.types import ToolContext, fail
from .action_wording import WALK_IN_TEMPLATES, is_action_status_question, status_text, typed_reply_text
from .cards import cards_for, shown_stations
from .catalog import MODEL_TOOLS, model_tool_by_name, model_tool_definitions
from .follow_ups import CONTINUES, has_context, is_follow_up, keeps_filters, plan_slot_follow_up, slot_answer, slot_follow_up
from .grounding_guard import guard_model_sentence, internal_detail
from .intent import (
    ALL_CHARGERS,
    action_request,
    ambiguous_charger,
    asks_for_favorites,
    changes_favorites,
    classify_message,
    detect_list_references,
    is_book_reply,
    is_decision_reply,
    is_payment_method_question,
    is_walk_in_cancel_question,
    named_charger,
    named_only_by_about,
    plan_references,
    radius_request,
    session_status_question,
)
from .normalize_args import normalize_args
from .prompt import CONVERSATIONAL_PROMPT, build_messages
from .references import RESULTS_MAX_AGE_MS, resolve_station_refs
from .replies import TEMPLATES, digest_for, reply_for
from .results import ExecutedTool
from .time_window import is_unclear, time_window, within_window


@dataclass
class OrchestratorLimits:
    max_iterations: int  # model calls in one turn
    max_tool_calls: int  # tool calls run in one turn, in total
    llm_timeout_ms: int  # longest wait for one model call (also bounded by the turn's deadline)


@dataclass
class TurnInput:
    driver: Any  # the verified driver: tools act with this driver's own credentials, nobody else's
    request_id: str
    user_text: str
    context: dict[str, Any]  # the web app's hints: selectedCarId, location {lat, lng}
    state: dict[str, Any]  # this driver's conversation state; references resolve against it and nothing else
    history: list[dict[str, str]]  # [{role, text}]
    deadline: float  # epoch ms by which the turn must end
    # The conversation's live action (kind and status only), if any: no id, hash or details, so nothing in a turn can act on it.
    pending_action: dict[str, str] | None = None
    # The driver's latest action of either kind in any state, to answer "what happened to my request?".
    latest_action: dict[str, str] | None = None
    declined_station_ids: list[str] | None = None


@dataclass
class TurnResult:
    outcome: str  # "answered" | "clarification" | "fallback"
    text: str
    state: dict[str, Any]
    meta: dict[str, Any]
    cards: list[dict[str, Any]] = field(default_factory=list)
    tool_records: list[dict[str, Any]] = field(default_factory=list)
    executed: list[ExecutedTool] = field(default_factory=list)
    clarification: dict[str, Any] | None = None


class TurnAbort(Exception):
    """The turn cannot produce any answer. "llm_unavailable" (before any tool ran) or "session_expired"."""

    def __init__(self, kind: str, message: str):
        super().__init__(message)
        self.kind = kind


@dataclass
class _Turn:
    """What the graph's nodes share while one turn runs."""

    input: TurnInput
    started: float
    state: dict[str, Any]
    meta: dict[str, Any]
    result: TurnResult | None = None
    next: str = ""
    # route -> session_status / slots_lookup / favorites / plan
    kind: str = ""
    status_kind: str | None = None
    lookup: dict[str, Any] | None = None
    said: dict[str, Any] | None = None
    radius_km: float | None = None
    keep_question: Callable[[], None] = lambda: None
    # the model loop
    plan: dict[str, Any] | None = None
    messages: list[LlmMessage] = field(default_factory=list)
    calls: list[LlmToolCall] = field(default_factory=list)
    executed: list[ExecutedTool] = field(default_factory=list)
    records: list[dict[str, Any]] = field(default_factory=list)
    seen: set[str] = field(default_factory=set)
    turn_start_list: str = ""
    final_text: str | None = None
    clarification: dict[str, Any] | None = None
    stop: str | None = None
    awaiting_retry: bool = False


class _GraphState(TypedDict):
    turn: _Turn


# Tool errors after which more tools cannot help: the driver has to act first. The reply says what to do.
_TERMINAL = {"NO_VEHICLES", "VEHICLE_SELECTION_REQUIRED", "VEHICLE_NOT_FOUND", "LOCATION_REQUIRED", "EVSPOT_UNAVAILABLE", "RATE_LIMITED", "TURN_TIMEOUT"}
_ACTION_REQUEST_REPLIES = {
    "pay": TEMPLATES["HOW_TO_PAY"],
    "refund": TEMPLATES["HOW_TO_REFUND"],
    "cancel_booking": TEMPLATES["HOW_TO_CANCEL_BOOKING"],
    "cancel_walk_in": WALK_IN_TEMPLATES["HOW_TO_CANCEL"],
    "start_charging": TEMPLATES["HOW_TO_START_CHARGING"],
    "stop_charging": TEMPLATES["HOW_TO_STOP_CHARGING"],
    "wallet": TEMPLATES["HOW_TO_USE_WALLET"],
}
# How many other messages a question about slots stays open through, and for how long once one has come in between.
_MAX_MESSAGES_BETWEEN = 2
_LATE_ANSWER_MAX_AGE_MS = 10 * 60_000
# Choosing a tool is not a place for variety: at any higher temperature the small model now and then skips the lookup.
_TOOL_CHOICE_TEMPERATURE = 0
# A model call needs at least this much of the turn left.
_MIN_LLM_BUDGET_MS = 2000
_THANKS = rx(r"\b(thanks?|thank you|thx|ty)\b")


def _wall_clock() -> float:
    return int(time.time() * 1000)


def _json(value: Any) -> str:
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False)


def _list_key(state: dict[str, Any]) -> str:
    return ",".join(r["stationId"] for r in state["lastResults"])


def _tool_message(name: str, content: str) -> LlmMessage:
    return LlmMessage("tool", content, tool_name=name)


def _listed(before: list[int] | None, data: dict[str, Any]) -> list[int]:
    """Charger numbers (1 is C1) listed for a station. Not always 1, 2, 3: chargers that don't fit the car are left out."""
    return sorted({*(before or []), *(c["chargerIndex"] + 1 for c in data["chargers"])})


def _fill_referred_stations(name: str, norm: dict[str, Any], plan: dict[str, Any]) -> None:
    """
    The model sometimes sends no station at all although the driver's own words were already read as one station of this
    conversation. Only an empty or missing value is filled, only with exactly those stations, and only for a tool that takes
    that many; a station the model did name is checked as before, never replaced.
    """
    referred: list[Any] = [*plan["positions"], *(["selected"] if plan["selected"] else [])]

    def empty(v: Any) -> bool:
        return v is None or v == "" or (isinstance(v, list) and all(x is None or x == "" for x in v))

    many = len(referred) >= 1 if name == "get_charger_availability" else name == "compare_stations" and len(referred) >= 2
    key = "stations" if many else "station" if name == "get_booking_slots" and len(referred) == 1 else None
    if not key or not empty(norm["args"].get(key)):
        return
    norm["args"][key] = referred if many else referred[0]
    norm["applied"].append(f"{key}: left empty, filled with {_json(norm['args'][key])} from the driver's message")


class Orchestrator:
    def __init__(
        self,
        llm: Any,
        tools: Any,
        limits: OrchestratorLimits,
        logger: ILogger,
        clock: Callable[[], float] = _wall_clock,
        sessions: Any = None,
    ):
        """`sessions` reads the driver's own payment and charging status. It is not a tool: the model cannot reach it."""
        self._llm = llm
        self._tools = tools
        self._limits = limits
        self._logger = logger
        self._clock = clock
        self._sessions = sessions
        self._graph = self._build_graph()

    def _build_graph(self) -> Any:
        graph = StateGraph(_GraphState)
        for name, node in (
            ("route", self._route),
            ("session_status", self._session_status),
            ("slots_lookup", self._slots_lookup),
            ("favorites", self._favorites),
            ("conversational", self._conversational),
            ("plan", self._plan),
            ("agent", self._agent),
            ("tools", self._run_tools),
            ("compose", self._compose_reply),
        ):
            graph.add_node(name, self._node(node))  # type: ignore[call-overload]

        def onward(state: _GraphState) -> str:
            return state["turn"].next or END

        graph.add_edge(START, "route")
        graph.add_conditional_edges("route", onward, ["session_status", "slots_lookup", "favorites", "conversational", "plan", END])
        graph.add_conditional_edges("plan", onward, ["agent", END])
        graph.add_conditional_edges("agent", onward, ["tools", "compose", END])
        graph.add_conditional_edges("tools", onward, ["agent", "compose"])
        for terminal in ("session_status", "slots_lookup", "favorites", "conversational", "compose"):
            graph.add_edge(terminal, END)
        return graph.compile()

    @staticmethod
    def _node(work: Callable[[_Turn], Any]) -> Callable[[_GraphState], Any]:
        async def node(state: _GraphState) -> _GraphState:
            turn = state["turn"]
            turn.next = ""
            await work(turn)
            return {"turn": turn}

        return node

    async def run(self, turn_input: TurnInput) -> TurnResult:
        """One turn, ended by its deadline: a model call gets only the time left, and an EV Spot read still open is ended."""
        return await with_turn_deadline(turn_input.deadline - self._clock(), lambda: self._turn(turn_input))

    async def _turn(self, turn_input: TurnInput) -> TurnResult:
        meta = {"model": self._llm.model, "llmCalls": 0, "toolCalls": [], "retryUsed": False, "normalizations": 0, "latencyMs": 0, "llmMs": 0, "promptTokens": 0, "replyTokens": 0}
        turn = _Turn(input=turn_input, started=self._clock(), state=copy.deepcopy(turn_input.state), meta=meta)
        # route, plan, up to max_iterations of agent + tools, compose: comfortably inside this.
        await self._graph.ainvoke({"turn": turn}, {"recursion_limit": 2 * self._limits.max_iterations + 10})
        assert turn.result is not None
        return turn.result

    def _done(self, turn: _Turn, outcome: str, text: str, clarification: dict[str, Any] | None = None) -> None:
        turn.meta["latencyMs"] = self._clock() - turn.started
        turn.result = TurnResult(outcome=outcome, text=text, state=turn.state, meta=turn.meta, clarification=clarification)

    # ---------- routing: everything decided without the model ----------

    async def _route(self, turn: _Turn) -> None:
        inp, state, meta = turn.input, turn.state, turn.meta
        text = inp.user_text

        # A question asked about slots. It is closed by this message unless the message turns out to have nothing to do with
        # slots or stations (keep_question), and even then only for a short while: a late "pm" must never complete a
        # forgotten lookup.
        pending = state.pop("pendingSlots", None)
        skipped = (pending or {}).get("skipped") or 0

        def keep_question() -> None:
            if pending and skipped < _MAX_MESSAGES_BETWEEN:
                state["pendingSlots"] = {**pending, "skipped": skipped + 1}

        turn.keep_question = keep_question

        def fixed(pre_routed: str, reply: str, outcome: str = "answered") -> None:
            meta["preRouted"] = pre_routed
            keep_question()
            self._done(turn, outcome, reply)

        # A typed answer to a request waiting for the driver: fixed wording for its kind, no model call, no state change.
        # Only that card's Approve or Reject button, with the request's hash, can act.
        if inp.pending_action and is_decision_reply(text):
            return fixed("action_card", typed_reply_text(inp.pending_action))
        # "Book it" with no request open: nothing to answer and no tool can book, so say what the assistant can do.
        if not inp.pending_action and is_book_reply(text):
            return fixed("nothing_to_book", TEMPLATES["CAPABILITIES"], "fallback")
        # A question about how the driver's request is going: its real state in fixed wording. Read-only.
        if inp.latest_action and is_action_status_question(text):
            return fixed("action_status", status_text(inp.latest_action))

        # Messages that never need a tool are handled here: nothing in them can reach EV Spot.
        turn.kind = classify_message(text)
        if turn.kind == "refuse_scope":
            return fixed("refuse_scope", TEMPLATES["OUT_OF_SCOPE"])

        # After another message has come in between, an answer must be unmistakably one, recent, and about the same map
        # selection.
        late = skipped > 0
        selected_id = (state.get("selectedStation") or {}).get("stationId")
        still_open = bool(pending) and self._clock() - to_ms(pending["at"]) <= (_LATE_ANSWER_MAX_AGE_MS if late else RESULTS_MAX_AGE_MS) and (not late or pending.get("selectedId") == selected_id)
        answer = slot_answer(text, pending, late) if pending and still_open else None
        if pending and answer:
            lookup = {"stationId": pending["stationId"], "name": pending["name"], "date": pending["date"]} if pending.get("stationId") else None
            if "station" in answer:
                r = resolve_station_refs([answer["station"]], state, from_ms(turn.started))
                if not r["ok"]:
                    meta["preRouted"] = "reference_clarification"
                    return self._done(turn, "clarification", r["clarification"]["message"], r["clarification"])
                lookup = {**r["stations"][0], "date": pending["date"]}
            decided: dict[str, Any] = {}
            if pending.get("answeredCharger") is not None:
                decided["charger"] = pending["answeredCharger"]
            decided.update({k: answer[k] for k in ("charger", "meridiem", "time") if k in answer})
            if lookup:
                turn.lookup, turn.said = lookup, {"text": pending["text"], "continuing": pending["continuing"], "decided": decided}
                turn.next = "slots_lookup"
                return

        # How paying works: the app's own answer. Nothing is paid.
        if is_payment_method_question(text):
            return fixed("payment_methods", TEMPLATES["PAYMENT_METHODS"])
        # The driver's own payment or charging status: read from EV Spot and worded from the result, with no model call and
        # no model tool. While a request is still being decided, "how is my booking?" keeps meaning the request (above);
        # payment, amount and charging questions always mean the session.
        status_q = session_status_question(text)
        if status_q and (status_q["specific"] or not (inp.latest_action and is_action_status_question(text))):
            keep_question()
            turn.status_kind = status_q.get("kind")
            turn.next = "session_status"
            return

        # Fixed answers with one right wording: no model call and no lookup.
        if is_walk_in_cancel_question(text):
            return fixed("walk_in_cancel", WALK_IN_TEMPLATES["HOW_TO_CANCEL"])
        asked = action_request(text)
        if asked:
            return fixed("action_request", _ACTION_REQUEST_REPLIES[asked])

        # "My favorite stations" is read straight from the saved list: the model cannot turn it into a nearest search. A
        # message that also points at a listed station ("slots at the second one") goes on as usual.
        if asks_for_favorites(text) and detect_list_references(text)["kind"] == "none":
            if changes_favorites(text):
                return fixed("favorites_edit", TEMPLATES["HOW_TO_EDIT_FAVORITES"])
            meta["preRouted"] = "favorites"
            turn.next = "favorites"
            return

        # "Within 700 km" is searched as asked, with no model call: the distance cannot be lost or changed on the way.
        turn.radius_km = radius_request(text)
        if turn.radius_km is not None:
            meta["preRouted"] = "radius"
            turn.next = "favorites"  # the same direct station list
            return

        # A day, time or station change to the slots last asked about has one meaning: looked up with no model call.
        follow = slot_follow_up(text)
        follow_plan = plan_slot_follow_up(follow, state, from_ms(turn.started)) if follow is not None else None
        if follow_plan and "clarification" in follow_plan:
            clarification = follow_plan["clarification"]
            meta["preRouted"] = "reference_clarification"
            # "Which station?" is answered with just its number: what was asked for is kept for that answer.
            if clarification["code"] == "AMBIGUOUS":
                selected = state.get("selectedStation")
                state["pendingSlots"] = {
                    "name": "",
                    "date": follow.get("date") or "today",  # type: ignore[union-attr]
                    "text": text[:300],
                    "continuing": False,
                    "ask": "station",
                    **({"selectedId": selected["stationId"]} if selected else {}),
                    "at": from_ms(turn.started),
                }
            return self._done(turn, "clarification", clarification["message"], clarification)
        if follow_plan:
            meta["preRouted"] = "slots_follow_up"
            turn.lookup, turn.said = follow_plan, {"text": text, "continuing": keeps_filters(text), "decided": {}}
            turn.next = "slots_lookup"
            return

        # Something to follow up on turns a message with no charging word into a task ("what about the other one?").
        if turn.kind == "conversational" and not (has_context(state) and is_follow_up(text)):
            meta["preRouted"] = "conversational"
            keep_question()
            turn.next = "conversational"
            return
        turn.next = "plan"

    # ---------- the model loop ----------

    async def _plan(self, turn: _Turn) -> None:
        inp, state = turn.input, turn.state
        # References to the latest list ("the second one", "all three") are read here, against this conversation only.
        plan = plan_references(detect_list_references(inp.user_text), state, from_ms(turn.started), RESULTS_MAX_AGE_MS)
        if plan and plan.get("problem"):
            turn.meta["preRouted"] = "reference_clarification"
            return self._done(turn, "clarification", plan["problem"]["message"], plan["problem"])
        if plan:
            turn.meta["referencedStations"] = {"positions": plan["positions"], "selected": plan["selected"]}
        turn.plan = plan
        ctx: dict[str, Any] = {"hasCar": bool(inp.context.get("selectedCarId")), "hasLocation": bool(inp.context.get("location"))}
        if plan:
            ctx["referenceHint"] = self._reference_hint(plan, state)
        turn.messages = build_messages(state, ctx, inp.history, inp.user_text, from_ms(turn.started))
        turn.turn_start_list = _list_key(state)
        turn.next = "agent"

    async def _agent(self, turn: _Turn) -> None:
        meta = turn.meta
        turn.next = "compose"
        if meta["llmCalls"] >= self._limits.max_iterations:
            turn.stop = "iteration_limit"
            return
        remaining = turn.input.deadline - self._clock()
        if remaining < _MIN_LLM_BUDGET_MS:
            turn.stop = "time_limit"
            return

        meta["llmCalls"] += 1
        call_started = self._clock()
        try:
            resp = await self._llm.chat(
                messages=turn.messages,
                tools=model_tool_definitions(),
                temperature=_TOOL_CHOICE_TEMPERATURE,
                timeout_ms=min(self._limits.llm_timeout_ms, remaining),
            )
        except LlmError as e:
            meta["llmMs"] += self._clock() - call_started
            if not turn.executed:
                raise TurnAbort("llm_unavailable", str(e)) from None
            turn.stop = "llm_failed"
            return
        self._count(meta, resp, call_started)

        if not resp.tool_calls:
            if turn.awaiting_retry:
                meta["retrySucceeded"] = False
            if resp.truncated:
                turn.stop = "truncated"
            else:
                turn.final_text = resp.content
            return
        turn.messages.append(LlmMessage("assistant", resp.content, tool_calls=resp.tool_calls))
        turn.calls = resp.tool_calls
        turn.next = "tools"

    def _count(self, meta: dict[str, Any], resp: Any, call_started: float) -> None:
        meta["llmMs"] += self._clock() - call_started
        meta["promptTokens"] += resp.prompt_tokens or 0
        meta["replyTokens"] += resp.reply_tokens or 0

    async def _run_tools(self, turn: _Turn) -> None:
        meta = turn.meta
        invalid = False
        for call in turn.calls:
            # Every call that is handled (valid or not) counts towards the turn's limit.
            if len(meta["toolCalls"]) >= self._limits.max_tool_calls:
                turn.messages.append(_tool_message(str(call.name), "Skipped: the tool call limit for this turn was reached."))
                turn.stop = "tool_limit"
                continue
            r = await self._handle_call(turn, call)
            turn.messages.append(_tool_message(str(call.name)[:64], r["message"]))
            if r["kind"] == "invalid":
                invalid = True
            if r["kind"] == "clarification":
                turn.clarification = r.get("clarification")
            if r["kind"] == "terminal":
                turn.stop = "terminal_error"
            if r["kind"] == "repeated":
                turn.stop = turn.stop or "repeated_call"
            if turn.clarification:
                break

        turn.next = "compose"
        if turn.clarification:
            turn.stop = "clarification"
            return
        if invalid:
            if meta["retryUsed"]:
                if turn.awaiting_retry:
                    meta["retrySucceeded"] = False
                turn.stop = turn.stop or "retry_failed"
                return
            meta["retryUsed"] = True
            turn.awaiting_retry = True
        elif turn.awaiting_retry:
            meta["retrySucceeded"] = True
            turn.awaiting_retry = False
        if not turn.stop:
            turn.next = "agent"

    async def _compose_reply(self, turn: _Turn) -> None:
        # A turn that looked at no station and asked nothing leaves an open question as it was.
        looked_only_at_car = all(t["tool"] == "get_selected_vehicle" for t in turn.meta["toolCalls"])
        if not turn.plan and not turn.clarification and not turn.state.get("pendingSlots") and looked_only_at_car:
            turn.keep_question()
        outcome, text, cards = self._compose(turn.executed, turn.final_text, turn.clarification, turn.stop, turn.state, turn.meta)
        turn.meta["latencyMs"] = self._clock() - turn.started
        if turn.stop:
            turn.meta["stopReason"] = turn.stop
        turn.result = TurnResult(outcome=outcome, text=text, cards=cards, state=turn.state, tool_records=turn.records, executed=turn.executed, clarification=turn.clarification, meta=turn.meta)

    # ---------- reads made without the model ----------

    def _finish_direct(self, turn: _Turn, exec_: ExecutedTool, record: dict[str, Any], error_code: str | None) -> None:
        turn.meta["toolCalls"].append({"tool": exec_.tool, "ok": exec_.ok, **({} if exec_.ok else {"errorCode": error_code})})
        outcome, text, cards = self._compose([exec_], None, None, None, turn.state, turn.meta)
        turn.meta["latencyMs"] = self._clock() - turn.started
        turn.result = TurnResult(outcome=outcome, text=text, cards=cards, state=turn.state, tool_records=[record], executed=[exec_], meta=turn.meta)

    async def _session_status(self, turn: _Turn) -> None:
        """Answers a payment, charging or session status question from EV Spot's own record. No model is called."""
        turn.meta["preRouted"] = "session_status"
        t0 = self._clock()
        kind = turn.status_kind
        args = {"kind": kind} if kind else {}
        if self._sessions is None:
            res: dict[str, Any] = {"ok": False, "code": "UNVERIFIED", "reason": "not_configured"}
        else:
            res = await before_deadline(
                lambda: self._sessions.read(turn.input.driver, kind, turn.input.request_id),
                lambda: {"ok": False, "code": "UNVERIFIED", "reason": "turn_deadline"},
            )
        duration = self._clock() - t0
        if not res["ok"] and res["code"] == "SESSION_EXPIRED":
            raise TurnAbort("session_expired", res["reason"])
        exec_ = (
            ExecutedTool("get_session_status", args, True, data=res["data"])
            if res["ok"]
            else ExecutedTool("get_session_status", args, False, error={"code": "EVSPOT_UNAVAILABLE", "message": res["reason"]})
        )
        record = {
            "iteration": 0,
            "tool": "get_session_status",
            "args": args,
            "normalizations": [],
            "ok": res["ok"],
            **({} if res["ok"] else {"errorCode": res["code"]}),
            "durationMs": duration,
            "resultDigest": digest_for(exec_),
        }
        self._finish_direct(turn, exec_, record, res.get("code"))

    async def _slots_lookup(self, turn: _Turn) -> None:
        """
        Free slots without the model: for a follow-up, or once the driver has answered what they meant. The same read the
        model's tool makes, with the station and day worked out from this conversation. When the filters are unclear, asks.
        """
        inp, state, meta = turn.input, turn.state, turn.meta
        plan, said = turn.lookup, turn.said
        assert plan is not None and said is not None
        await self._learn_chargers(inp, said["text"], state, plan["stationId"], plan["date"])
        filters = self._slot_filters(said["text"], state, plan["stationId"], said["continuing"], said["decided"])
        if "question" in filters:
            meta["preRouted"] = "slot_question"
            self._hold_slots(state, plan, said, filters)
            return self._done(turn, "clarification", filters["question"]["message"], filters["question"])
        meta["preRouted"] = "slots_follow_up"
        args = {"stationId": plan["stationId"], "date": plan["date"], **({"chargerIndex": filters["chargerIndex"]} if "chargerIndex" in filters else {})}
        t0 = self._clock()
        result = self._narrowed(await self._run_tool("get_booking_slots", args, self._tool_context(inp)), filters.get("window"))
        duration = self._clock() - t0
        if not result["ok"] and result["error"]["code"] == "SESSION_EXPIRED":
            raise TurnAbort("session_expired", result["error"]["message"])
        names = {plan["stationId"]: plan["name"]}
        exec_ = (
            ExecutedTool("get_booking_slots", args, True, data=result["data"], station_names=names)
            if result["ok"]
            else ExecutedTool("get_booking_slots", args, False, error=result["error"], station_names=names)
        )
        if result["ok"]:
            self._remember_slots(state, result["data"], plan["name"], filters)
        error_code = None if result["ok"] else result["error"]["code"]
        record = {
            "iteration": 0,
            "tool": "get_booking_slots",
            "args": args,
            "normalizations": [],
            "ok": result["ok"],
            **({} if result["ok"] else {"errorCode": error_code}),
            "durationMs": duration,
            "resultDigest": digest_for(exec_),
        }
        self._finish_direct(turn, exec_, record, error_code)

    async def _favorites(self, turn: _Turn) -> None:
        """
        Lists stations without the model: the driver's favorites, or those within the distance they named. They become the
        list that "1", "2", ... refer to.
        """
        inp, state = turn.input, turn.state
        text = inp.user_text.lower()
        sort_by = "cheapest" if "cheap" in text else "fastest" if "fast" in text else "nearest"
        args: dict[str, Any] = {"sortBy": sort_by}
        if turn.radius_km is not None:
            args.update(maxDistanceKm=turn.radius_km, limit=5)
        t0 = self._clock()
        result = await self._run_tool("find_compatible_stations", args, self._tool_context(inp))
        duration = self._clock() - t0
        if not result["ok"] and result["error"]["code"] == "SESSION_EXPIRED":
            raise TurnAbort("session_expired", result["error"]["message"])
        exec_ = ExecutedTool("find_compatible_stations", args, True, data=result["data"]) if result["ok"] else ExecutedTool("find_compatible_stations", args, False, error=result["error"])
        if result["ok"]:
            previous = _list_key(state)
            state.pop("lastSlots", None)
            state["lastResults"] = [{"position": s["position"], "stationId": s["stationId"], "name": s["name"]} for s in shown_stations(result["data"])]
            state["lastResultsAt"] = from_ms(self._clock())
            exec_.replaced_earlier_list = bool(previous) and previous != _list_key(state)
        error_code = None if result["ok"] else result["error"]["code"]
        record = {
            "iteration": 0,
            "tool": "find_compatible_stations",
            "args": args,
            "normalizations": [],
            "ok": result["ok"],
            **({} if result["ok"] else {"errorCode": error_code}),
            "durationMs": duration,
            "resultDigest": digest_for(exec_),
        }
        self._finish_direct(turn, exec_, record, error_code)

    async def _run_tool(self, name: str, args: dict[str, Any], ctx: ToolContext) -> dict[str, Any]:
        """A tool is not started, or waited for, past the turn's deadline."""
        return await before_deadline(lambda: self._tools.execute(name, args, ctx), lambda: fail("TURN_TIMEOUT", TEMPLATES["TIMED_OUT"]))

    # ---------- slot filters ----------

    def _slot_filters(self, text: str, state: dict[str, Any], station_id: str, continuing: bool, decided: dict[str, Any]) -> dict[str, Any]:
        """
        Which charger and time of day a slot lookup is narrowed to: what this message says, what the driver answered when
        asked, and for a message that carries on from the slots just shown, what was chosen then. A charger is kept only at
        the same station: each station numbers its own. Anything unclear becomes a question, never a guess.

        Returns {"chargerIndex"?, "window"?}, or {"ask", "charger"?, "question"}.
        """
        shown = state.get("lastSlots")
        last = shown if continuing and shown and self._clock() - to_ms(shown["at"]) <= RESULTS_MAX_AGE_MS else None
        carried = last.get("chargerIndex") if last and last["stationId"] == station_id else None
        named = named_charger(text)
        unsure = ambiguous_charger(text)
        which_c = {"code": "AMBIGUOUS_CHARGER", "message": TEMPLATES["WHICH_C"]}
        charger = decided.get("charger")
        index: int | None
        if isinstance(charger, int):
            index = charger - 1
        elif charger == "car":
            index = carried
        elif charger == "all":
            index = None
        # "What about C2?" means the charger only when the slot list just shown here has one; otherwise it may be a car.
        elif named is not None and named_only_by_about(text) and named not in ((self._shown_here(state, station_id) or {}).get("listedChargers") or []):
            return {"ask": "charger", "charger": named, "question": which_c}
        elif named is not None:
            index = named - 1
        elif unsure is not None:
            return {"ask": "charger", "charger": unsure, "question": which_c}
        else:
            index = None if ALL_CHARGERS.search(text) else carried

        read = decided.get("time") or time_window(text, decided.get("meridiem"))
        if is_unclear(read):
            message = TEMPLATES["AM_OR_PM"] if read["unclear"] == "meridiem" else TEMPLATES["WHAT_TIME"]
            return {"ask": read["unclear"], "question": {"code": "AMBIGUOUS_TIME", "message": message}}
        window = None if read == "all" else (read if read is not None else (last or {}).get("window"))
        return {**({"chargerIndex": index} if index is not None else {}), **({"window": window} if window else {})}

    def _shown_here(self, state: dict[str, Any], station_id: str) -> dict[str, Any] | None:
        """The slots just shown at this station, while they are recent enough to be what the driver means."""
        last = state.get("lastSlots")
        return last if last and last["stationId"] == station_id and self._clock() - to_ms(last["at"]) <= RESULTS_MAX_AGE_MS else None

    async def _learn_chargers(self, inp: TurnInput, text: str, state: dict[str, Any], station_id: str, date: str) -> None:
        """
        A list narrowed to one charger does not say which others the station has. Before "what about C1?" is judged against
        it, the same day is read without the narrowing (a read, like any slot list) to learn the chargers it lists.
        """
        last = self._shown_here(state, station_id)
        named = named_charger(text)
        if not last or last.get("chargerIndex") is None or named is None or not named_only_by_about(text) or named in (last.get("listedChargers") or []):
            return
        result = await self._run_tool("get_booking_slots", {"stationId": station_id, "date": date}, self._tool_context(inp))
        if not result["ok"] and result["error"]["code"] == "SESSION_EXPIRED":
            raise TurnAbort("session_expired", result["error"]["message"])
        if result["ok"]:
            state["lastSlots"] = {**last, "listedChargers": _listed(last.get("listedChargers"), result["data"])}

    def _hold_slots(self, state: dict[str, Any], plan: dict[str, Any], said: dict[str, Any], q: dict[str, Any]) -> None:
        """Keeps what was asked for, so the driver's answer can complete the lookup."""
        answered = said["decided"].get("charger")
        selected = state.get("selectedStation")
        state["pendingSlots"] = {
            "stationId": plan["stationId"],
            "name": plan["name"],
            "date": plan["date"],
            "text": said["text"][:300],
            "continuing": said["continuing"],
            "ask": q["ask"],
            **({"charger": q["charger"]} if q.get("charger") is not None else {}),
            **({"answeredCharger": answered} if answered is not None else {}),
            **({"selectedId": selected["stationId"]} if selected else {}),
            "at": from_ms(self._clock()),
        }

    @staticmethod
    def _narrowed(result: dict[str, Any], window: dict[str, int] | None) -> dict[str, Any]:
        return {**result, "data": within_window(result["data"], window)} if result["ok"] and window else result

    def _remember_slots(self, state: dict[str, Any], data: dict[str, Any], name: str, filters: dict[str, Any]) -> None:
        # A list narrowed to one charger does not forget the others already listed for this station.
        previous = state.get("lastSlots")
        before = previous.get("listedChargers") if previous and previous["stationId"] == data["stationId"] else None
        state["lastSlots"] = {"stationId": data["stationId"], "name": name, "date": data["date"], "at": from_ms(self._clock()), "listedChargers": _listed(before, data), **filters}

    @staticmethod
    def _tool_context(inp: TurnInput) -> ToolContext:
        return ToolContext(
            driver=inp.driver,
            request_id=inp.request_id,
            selected_car_id=inp.context.get("selectedCarId") or None,
            location=inp.context.get("location") or None,
            declined_station_ids=inp.declined_station_ids or None,
            favorites_only=asks_for_favorites(inp.user_text),
        )

    # ---------- one tool call ----------

    async def _handle_call(self, turn: _Turn, call: LlmToolCall) -> dict[str, Any]:
        """Checks and runs one tool call. Returns {"kind", "message", "clarification"?}: what the model is told."""
        meta, state, inp, plan = turn.meta, turn.state, turn.input, turn.plan
        name = str(call.name or "")[:64]

        def record(ok: bool, normalizations: list[str], duration: float = 0, error_code: str | None = None, **extra: Any) -> None:
            code = {"errorCode": error_code} if error_code else {}
            turn.records.append({"iteration": meta["llmCalls"], "tool": name, "argsRaw": call.arguments, "normalizations": normalizations, "ok": ok, "durationMs": duration, **code, **extra})
            meta["toolCalls"].append({"tool": name, "ok": ok, **code})

        def invalid(message: str) -> dict[str, Any]:
            return {"kind": "invalid", "message": message}

        def ask(clarification: dict[str, Any]) -> dict[str, Any]:
            return {"kind": "clarification", "message": f"Needs the driver: {clarification['message']}", "clarification": clarification}

        tool = model_tool_by_name(name)
        if not tool:
            record(False, [], error_code="UNKNOWN_TOOL")
            tool_names = ", ".join(t.name for t in MODEL_TOOLS)
            return invalid(
                f'Error: there is no tool called "{name}". The tools are: {tool_names}. They only look things up: nothing here can book, approve, confirm or pay. Only the driver can send a booking request, with Approve on the booking card. Call one of them, or answer without a tool.'
            )

        norm = normalize_args(call.arguments, tool.normalization)
        if not norm["ok"]:
            record(False, [], error_code="INVALID_ARGUMENTS")
            return invalid(f"Error: {norm['message']} Send the arguments as a JSON object.")
        list_unchanged = _list_key(state) == turn.turn_start_list
        if plan and list_unchanged:
            _fill_referred_stations(name, norm, plan)
        applied: list[str] = norm["applied"]
        meta["normalizations"] += len(applied)
        try:
            parsed = tool.schema.model_validate(norm["args"]).model_dump(exclude_none=True)
        except ValidationError as e:
            issues = "; ".join(f"{'.'.join(map(str, i['loc'])) or 'arguments'}: {i['msg']}" for i in e.errors())
            record(False, applied, error_code="INVALID_ARGUMENTS")
            hint = (
                " No station list has been shown yet: to find stations, call find_compatible_stations."
                if name not in ("find_compatible_stations", "get_selected_vehicle") and not state["lastResults"]
                else ""
            )
            return invalid(f"Error: invalid arguments for {name}: {issues}.{hint} Fix them and call again, or answer without a tool.")

        # The driver referred to stations already shown: a new search would silently replace that list, and the model may
        # not point at stations the driver did not mention.
        if plan:
            wanted = [*map(str, plan["positions"]), *(["selected"] if plan["selected"] else [])]
            if name == "find_compatible_stations" and list_unchanged:
                record(False, applied, error_code="REFERS_TO_SHOWN_LIST")
                stations = _json([w if w == "selected" else int(w) for w in wanted])
                return invalid(
                    f"Error: the driver is asking about {', '.join(wanted)} of the list already shown. Do not search again: use get_charger_availability, get_booking_slots or compare_stations with stations {stations}."
                )
            sent = parsed.get("stations", [parsed["station"]] if "station" in parsed else [])
            invented = [r for r in map(str, sent) if r not in wanted]
            if list_unchanged and invented:
                record(False, applied, error_code="REFERENCE_MISMATCH")
                return invalid(
                    f"Error: the driver only referred to {', '.join(wanted)}; {', '.join(invented)} {'was' if len(invented) == 1 else 'were'} not mentioned. Use exactly the stations the driver referred to."
                )

        # The model adds a charger unasked, which would hide the others: its choice is dropped, and the filter is set below
        # from the driver's own words.
        model_args = parsed
        sent_charger = None
        if name == "get_booking_slots":
            sent_charger = parsed.get("charger")
            model_args = {k: v for k, v in parsed.items() if k != "charger"}

        now = from_ms(self._clock())
        internal = tool.to_internal(model_args, state, now)
        if not internal["ok"]:
            record(False, applied, error_code=f"CLARIFY_{internal['clarification']['code']}")
            return ask(internal["clarification"])
        args: dict[str, Any] = dict(internal["args"])

        window = None
        if name == "get_booking_slots":
            station_id = str(args["stationId"])
            said: dict[str, Any] = {"text": inp.user_text, "continuing": bool(CONTINUES.search(inp.user_text)), "decided": {}}
            await self._learn_chargers(inp, said["text"], state, station_id, str(args["date"]))
            filters = self._slot_filters(said["text"], state, station_id, said["continuing"], said["decided"])
            if "question" in filters:
                shown = next((r for r in state["lastResults"] if r["stationId"] == station_id), None) or state.get("selectedStation")
                self._hold_slots(state, {"stationId": station_id, "name": (shown or {}).get("name", ""), "date": str(args["date"])}, said, filters)
                record(False, applied, error_code=f"CLARIFY_{filters['question']['code']}")
                return ask(filters["question"])
            window = filters.get("window")
            index = filters.get("chargerIndex")
            if index is not None:
                args["chargerIndex"] = index
            used = None if index is None else index + 1
            if sent_charger != used:
                applied.append(f"charger: {sent_charger} removed (not asked for)" if used is None else f"charger: set to {used}, as the driver chose")

        key = f"{name}:{json.dumps(args, sort_keys=True, separators=(',', ':'))}"
        if key in turn.seen:
            record(False, applied, error_code="REPEATED_CALL", args=args)
            return {"kind": "repeated", "message": "Already done this turn; the app shows that result. Answer the driver now."}
        turn.seen.add(key)

        known = {r["stationId"]: r["name"] for r in state["lastResults"]}
        if state.get("selectedStation"):
            known[state["selectedStation"]["stationId"]] = state["selectedStation"]["name"]
        ids = [i for i in [args.get("stationId"), *args.get("stationIds", [])] if isinstance(i, str)]
        names = {i: known[i] for i in ids if i in known}

        t0 = self._clock()
        result = self._narrowed(await self._run_tool(name, args, self._tool_context(inp)), window)
        duration = self._clock() - t0
        exec_ = ExecutedTool(name, args, True, data=result["data"], station_names=names) if result["ok"] else ExecutedTool(name, args, False, error=result["error"], station_names=names)
        previous_list = _list_key(state)
        digest = digest_for(exec_)
        record(result["ok"], applied, duration, None if result["ok"] else result["error"]["code"], args=args, resultDigest=digest)

        if not result["ok"] and result["error"]["code"] == "SESSION_EXPIRED":
            raise TurnAbort("session_expired", result["error"]["message"])
        turn.executed.append(exec_)

        # Looking at something else ends the slots as the thing a follow-up is about.
        if result["ok"] and name not in ("get_booking_slots", "get_selected_vehicle"):
            state.pop("lastSlots", None)
        if result["ok"] and name == "get_booking_slots":
            filters = {**({"chargerIndex": args["chargerIndex"]} if args.get("chargerIndex") is not None else {}), **({"window": window} if window else {})}
            self._remember_slots(state, result["data"], names.get(str(args["stationId"]), ""), filters)
        # The list the driver now sees becomes what "1", "2", ... mean.
        if result["ok"] and name == "find_compatible_stations":
            state["lastResults"] = [{"position": s["position"], "stationId": s["stationId"], "name": s["name"]} for s in shown_stations(result["data"])]
            state["lastResultsAt"] = now
            # Never replace a list silently: the reply says the numbers now refer to the new list.
            if previous_list and previous_list != _list_key(state):
                exec_.replaced_earlier_list = True
        if not result["ok"] and result["error"]["code"] in _TERMINAL:
            return {"kind": "terminal", "message": digest}
        return {"kind": "ran", "message": digest}

    # ---------- conversation without tools ----------

    async def _conversational(self, turn: _Turn) -> None:
        """A conversational message: one model call with no tools offered, so no EV Spot call can happen."""
        inp, meta = turn.input, turn.meta
        fallback = TEMPLATES["THANKS"] if _THANKS.search(inp.user_text) else TEMPLATES["GREETING"]
        remaining = inp.deadline - self._clock()
        if remaining < _MIN_LLM_BUDGET_MS:
            return self._done(turn, "fallback", fallback)
        meta["llmCalls"] += 1
        t0 = self._clock()
        try:
            resp = await self._llm.chat(
                messages=[LlmMessage("system", CONVERSATIONAL_PROMPT), *[LlmMessage(m["role"], m["text"]) for m in inp.history], LlmMessage("user", inp.user_text)],
                timeout_ms=min(self._limits.llm_timeout_ms, remaining),
            )
        except LlmError:
            meta["llmMs"] += self._clock() - t0
            meta["stopReason"] = "llm_failed"
            return self._done(turn, "fallback", fallback)
        self._count(meta, resp, t0)
        # No tools were offered; any tool call is ignored, never run.
        if resp.truncated or resp.tool_calls:
            meta["guard"] = "truncated" if resp.truncated else "tool_call_ignored"
            return self._done(turn, "fallback", fallback)
        g = guard_model_sentence(resp.content, [])
        if g["ok"]:
            return self._done(turn, "answered", g["text"])
        meta["guard"] = g["reason"]
        self._done(turn, "fallback", fallback)

    def _reference_hint(self, plan: dict[str, Any], state: dict[str, Any]) -> str:
        """Tells the model which stations the driver's message refers to, by number and name (never by id)."""
        parts = []
        for p in plan["positions"]:
            name = next((r["name"] for r in state["lastResults"] if r["position"] == p), "")
            parts.append(f"{p}. {name}".strip())
        if plan["selected"] and state.get("selectedStation"):
            parts.append(f'"selected" ({state["selectedStation"]["name"]})')
        refs = _json([*plan["positions"], *(["selected"] if plan["selected"] else [])])
        return f"The driver's message refers to: {'; '.join(parts)}. Use exactly these references (stations: {refs}). Do not search again."

    # ---------- the reply ----------

    def _compose(
        self,
        executed: list[ExecutedTool],
        final_text: str | None,
        clarification: dict[str, Any] | None,
        stop: str | None,
        state: dict[str, Any],
        meta: dict[str, Any],
    ) -> tuple[str, str, list[dict[str, Any]]]:
        """(outcome, text, cards)"""
        cards = cards_for(executed)

        # Last check on every part meant for the driver: nothing that exposes internal details goes out.
        def checked(part: str) -> str:
            leak = internal_detail(part)
            if not leak:
                return part
            self._logger.warn("Reply part withheld: internal detail", {"leak": leak})
            return TEMPLATES["GENERIC_ERROR"]

        factual = list(dict.fromkeys(checked(part) for part in map(reply_for, executed) if part))
        # Names the model's own sentence must not repeat. Some card rows have no name (a station EV Spot no longer lists).
        names = [r["name"] for r in state["lastResults"]]
        if state.get("selectedStation"):
            names.append(state["selectedStation"]["name"])
        names += [s.get("name") for c in cards for s in c.get("stations", [])]
        # The car's name is a fact too: a bare "Nexon" as the model's sentence says nothing and looks broken.
        names += [e.data["vehicle"].get("nickname") for e in executed if isinstance(e.data, dict) and e.data.get("vehicle")]
        names = [n for n in names if isinstance(n, str) and n.strip()]

        if clarification:
            return "clarification", "\n\n".join([*factual, clarification["message"]]), cards

        if not executed:
            # After a refused call the model's own words would describe a lookup that never happened: use fixed wording.
            if final_text is not None and meta["retryUsed"]:
                meta["guard"] = "after_refused_call"
                missing = any(t.get("errorCode") == "UNKNOWN_TOOL" for t in meta["toolCalls"])
                return "fallback", TEMPLATES["CAPABILITIES" if missing else "RETRY_FAILED"], cards
            if final_text is not None:
                g = guard_model_sentence(final_text, names)
                if g["ok"]:
                    return "answered", g["text"], cards
                meta["guard"] = g["reason"]
                return "fallback", TEMPLATES["CAPABILITIES"], cards
            key = "RETRY_FAILED" if stop == "retry_failed" else "CAPABILITIES" if stop == "truncated" else "NOTHING_FOUND_IN_LIMIT"
            return "fallback", TEMPLATES[key], cards

        lead = None
        if final_text is not None:
            g = guard_model_sentence(final_text, names)
            if g["ok"]:
                lead = g["text"]
            else:
                meta["guard"] = g["reason"]
        limited = stop in ("iteration_limit", "tool_limit", "time_limit")
        # Cut off by the turn's deadline: the timed-out lookup says so itself, after whatever was found in time.
        timed_out = any(not e.ok and (e.error or {}).get("code") == "TURN_TIMEOUT" for e in executed)
        prefix = None if timed_out else TEMPLATES["LIMIT_REACHED"] if limited else TEMPLATES["WORDING_UNAVAILABLE"] if stop == "llm_failed" else lead
        suffix = TEMPLATES["RETRY_FAILED"] if stop == "retry_failed" else None
        fallback = timed_out or limited or stop in ("llm_failed", "retry_failed", "truncated")
        if fallback:
            self._logger.info("Agent turn used fixed wording", {"stopReason": stop})
        return "fallback" if fallback else "answered", "\n\n".join(p for p in [prefix, *factual, suffix] if p), cards
