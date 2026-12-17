from typing import Any

from starlette.responses import JSONResponse

from src.shared.constants.error_codes import ERROR_CODES
from src.shared.constants.messages import COMMON_MESSAGES
from src.shared.constants.status_code import StatusCode
from src.shared.utils.response_helper import ResponseHelper


class HealthController:
    def __init__(self, readiness: Any):
        self._readiness = readiness

    async def live(self) -> JSONResponse:
        """Liveness: answers as long as the process can serve HTTP."""
        return ResponseHelper.success(StatusCode.OK, COMMON_MESSAGES.LIVE, {"service": "ev-spot-agent", "status": "ok"})

    async def ready(self) -> JSONResponse:
        """Readiness: 200 when every dependency is up, 503 (with each dependency's state) when one is not."""
        report = await self._readiness.check()
        if report["ready"]:
            return ResponseHelper.success(StatusCode.OK, COMMON_MESSAGES.READY, {"status": "ready", "checks": report["checks"]})
        return ResponseHelper.error(StatusCode.SERVICE_UNAVAILABLE, COMMON_MESSAGES.NOT_READY, ERROR_CODES.NOT_READY, data={"status": "not_ready", "checks": report["checks"]})
