"""Builds an orchestrator over a scripted model and the fake EV Spot, and the input of one turn."""

import time
from datetime import UTC, datetime, timedelta
from typing import Any

from src.modules.agent.orchestration.orchestrator import Orchestrator, OrchestratorLimits, TurnInput
from src.modules.agent.tools.index import create_driver_tools

from .fakes import CAR_ID, S1, S2, S3, Api, Log, ScriptedLlm, driver_session

NAMES = {S1: "Marine Drive Hub", S2: "Kaloor Budget", S3: "Fort Kochi Fast"}


def ago(**delta: float) -> datetime:
    return datetime.now(UTC) - timedelta(**delta)


def shown(*ids: str) -> list[dict[str, Any]]:
    return [{"position": i + 1, "stationId": s, "name": NAMES[s]} for i, s in enumerate(ids or (S1, S2, S3))]


def orchestrator(llm: ScriptedLlm, api: Api) -> Orchestrator:
    return Orchestrator(llm, create_driver_tools(api, Log()), OrchestratorLimits(3, 4, 30_000), Log())


def turn(user_text: str, state: dict[str, Any] | None = None, **over: Any) -> TurnInput:
    values: dict[str, Any] = {
        "driver": driver_session(),
        "request_id": "r",
        "user_text": user_text,
        "context": {"selectedCarId": CAR_ID},
        "state": state if state is not None else {"lastResults": []},
        "history": [],
        "deadline": time.time() * 1000 + 60_000,
        **over,
    }
    return TurnInput(**values)
