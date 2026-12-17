from typing import Any

from starlette.responses import JSONResponse

from src.shared.constants.messages import AUTH_MESSAGES
from src.shared.constants.status_code import StatusCode
from src.shared.utils.response_helper import ResponseHelper


class SessionController:
    async def get(self, ctx: Any) -> JSONResponse:
        """The driver this request was verified as. Lets the web app check, before opening the assistant, that it may use it."""
        d = ctx.driver
        driver = {"id": d.user_id, "role": d.role, **({"name": d.name} if d.name else {})}
        return ResponseHelper.success(StatusCode.OK, AUTH_MESSAGES.SESSION_CHECKED, {"driver": driver})
