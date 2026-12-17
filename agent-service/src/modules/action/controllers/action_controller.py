"""HTTP only. Behind the driver guards: ctx.driver is the verified driver, the only identity used."""

from typing import Any

from starlette.responses import JSONResponse

from src.shared.constants.messages import ACTION_MESSAGES
from src.shared.constants.status_code import StatusCode
from src.shared.utils.response_helper import ResponseHelper


class ActionController:
    def __init__(self, proposals: Any, approvals: Any, walk_in_proposals: Any = None, walk_in_approvals: Any = None):
        self._proposals = proposals
        self._approvals = approvals
        self._walk_in_proposals = walk_in_proposals
        self._walk_in_approvals = walk_in_approvals

    async def propose(self, ctx: Any) -> JSONResponse:
        action = await self._proposals.propose(ctx.driver, ctx.valid.params.id, ctx.valid.body.model_dump(), ctx.request_id)
        return ResponseHelper.success(StatusCode.CREATED, ACTION_MESSAGES.PROPOSED, {"action": action})

    async def propose_walk_in(self, ctx: Any) -> JSONResponse:
        action = await self._walk_in_proposals.propose(ctx.driver, ctx.valid.params.id, ctx.valid.body.model_dump(), ctx.request_id)
        return ResponseHelper.success(StatusCode.CREATED, ACTION_MESSAGES.WALK_IN_PROPOSED, {"action": action})

    async def approve(self, ctx: Any) -> JSONResponse:
        p = ctx.valid.params
        result = await self._approvals.approve(ctx.driver, p.id, p.actionId, ctx.valid.body.paramsHash, ctx.request_id)
        return ResponseHelper.success(StatusCode.OK, ACTION_MESSAGES.APPROVED, result)

    async def reject(self, ctx: Any) -> JSONResponse:
        p = ctx.valid.params
        return ResponseHelper.success(StatusCode.OK, ACTION_MESSAGES.REJECTED, {"action": await self._approvals.reject(ctx.driver, p.id, p.actionId)})

    async def approve_walk_in(self, ctx: Any) -> JSONResponse:
        p = ctx.valid.params
        result = await self._walk_in_approvals.approve(ctx.driver, p.id, p.actionId, ctx.valid.body.paramsHash, ctx.request_id)
        return ResponseHelper.success(StatusCode.OK, ACTION_MESSAGES.WALK_IN_APPROVED, result)

    async def reject_walk_in(self, ctx: Any) -> JSONResponse:
        p = ctx.valid.params
        return ResponseHelper.success(StatusCode.OK, ACTION_MESSAGES.REJECTED, {"action": await self._walk_in_approvals.reject(ctx.driver, p.id, p.actionId)})
