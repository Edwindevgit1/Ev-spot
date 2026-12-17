"""
Makes a walk-in proposal: what the driver will be asked to approve. Nothing is requested: no walk-in is opened, no charger
or slot is held, and no money moves. The sequence is the booking proposal's own (proposal_flow.py). Reads only.
"""

import uuid
from collections.abc import Callable
from typing import Any

from src.shared.utils.logger import ILogger

from ..dtos.walk_in_action_dto import to_walk_in_action_dto
from ..rules.walk_in_params import parse_walk_in_params
from .proposal_flow import run_proposal
from .walk_in_check import check_walk_in


class WalkInProposalService:
    def __init__(self, actions: Any, conversations: Any, evspot: Any, ttl_seconds: int, retention_days: int, logger: ILogger, clock: Callable[[], float]):
        self._actions = actions
        self._conversations = conversations
        self._evspot = evspot
        self._ttl_seconds = ttl_seconds
        self._retention_days = retention_days
        self._logger = logger
        self._clock = clock

    async def propose(self, driver: Any, conversation_id: str, body: dict[str, Any], request_id: str | None = None) -> dict[str, Any]:
        request_id = request_id or str(uuid.uuid4())
        params, params_hash = parse_walk_in_params({"stationId": body["stationId"], "carId": body["selectedCarId"]})
        action = await run_proposal(
            actions=self._actions,
            conversations=self._conversations,
            ttl_seconds=self._ttl_seconds,
            retention_days=self._retention_days,
            logger=self._logger,
            clock=self._clock,
            driver=driver,
            conversation_id=conversation_id,
            request_id=request_id,
            label="Walk-in proposal",
            check=lambda now: check_walk_in(self._evspot, driver, params, request_id, now),
            create=lambda display, when, now: self._actions.create(driver.user_id, conversation_id, {"kind": "walk_in", "params": params, "paramsHash": params_hash, "display": display, **when}, now),
        )
        return to_walk_in_action_dto(action)
