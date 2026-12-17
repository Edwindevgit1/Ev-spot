"""
Makes a booking proposal: what the driver will be asked to approve. Bound to the verified driver, the conversation and the
exact params (by their hash). Every fact shown is read from EV Spot as the driver, now. Nothing is booked and no money
moves. This service is given reads only.
"""

import uuid
from collections.abc import Callable
from typing import Any

from src.shared.utils.logger import ILogger

from ..dtos.action_dto import to_action_dto
from ..rules.booking_params import parse_booking_params
from .booking_check import check_booking
from .proposal_flow import run_proposal


class ProposalService:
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
        rest = {k: v for k, v in body.items() if k != "selectedCarId"}
        params, params_hash = parse_booking_params({**rest, "carId": body["selectedCarId"]})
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
            label="Booking proposal",
            check=lambda now: check_booking(self._evspot, driver, params, request_id, now),
            create=lambda display, when, now: self._actions.create(driver.user_id, conversation_id, {"params": params, "paramsHash": params_hash, "display": display, **when}, now),
        )
        return to_action_dto(action)
