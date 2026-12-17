"""HTTP only. Every route sits behind the driver guards: ctx.driver is the verified driver, the only identity used."""

from typing import Any

from starlette.responses import JSONResponse, Response

from src.shared.constants.messages import CONVERSATION_MESSAGES
from src.shared.constants.status_code import StatusCode
from src.shared.utils.response_helper import ResponseHelper


class ConversationController:
    def __init__(self, service: Any):
        self._service = service

    async def create(self, ctx: Any) -> JSONResponse:
        return ResponseHelper.success(StatusCode.CREATED, CONVERSATION_MESSAGES.CREATED, {"conversation": await self._service.create(ctx.driver)})

    async def list(self, ctx: Any) -> JSONResponse:
        return ResponseHelper.success(StatusCode.OK, CONVERSATION_MESSAGES.FETCHED, {"conversations": await self._service.list(ctx.driver, ctx.valid.query.limit)})

    async def get(self, ctx: Any) -> JSONResponse:
        detail = await self._service.get(ctx.driver, ctx.valid.params.id, ctx.valid.query.before)
        return ResponseHelper.success(StatusCode.OK, CONVERSATION_MESSAGES.FOUND, detail)

    async def remove(self, ctx: Any) -> Response:
        await self._service.delete(ctx.driver, ctx.valid.params.id)
        return Response(status_code=204)

    async def post_message(self, ctx: Any) -> JSONResponse:
        answer = await self._service.turn(ctx.driver, ctx.valid.params.id, ctx.valid.body, ctx.request_id)
        return ResponseHelper.success(StatusCode.OK, CONVERSATION_MESSAGES.ANSWERED, answer)

    async def select_station(self, ctx: Any) -> JSONResponse:
        conversation = await self._service.select_station(ctx.driver, ctx.valid.params.id, ctx.valid.body.stationId, ctx.request_id)
        return ResponseHelper.success(StatusCode.OK, CONVERSATION_MESSAGES.STATION_SELECTED, {"conversation": conversation})
