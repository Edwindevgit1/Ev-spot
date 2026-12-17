"""Turns every failure into the API's error response. Unexpected errors are logged; the client learns nothing internal."""

from starlette.responses import JSONResponse

from src.modules.evspot.errors import EvSpotApiError, EvSpotUnavailableError
from src.shared.constants.error_codes import ERROR_CODES
from src.shared.constants.messages import AUTH_MESSAGES, COMMON_MESSAGES
from src.shared.constants.status_code import StatusCode
from src.shared.errors.app_error import AppError
from src.shared.utils.logger import Logger
from src.shared.utils.response_helper import ResponseHelper


def error_response(error: Exception, request_id: str | None) -> JSONResponse:
    if isinstance(error, AppError):
        return ResponseHelper.error(error.status_code, error.message, error.code, error.errors)
    # The EV Spot server refused or failed a call made for this request.
    if isinstance(error, EvSpotApiError):
        if error.status == StatusCode.UNAUTHORIZED:
            return ResponseHelper.error(StatusCode.UNAUTHORIZED, AUTH_MESSAGES.NOT_AUTHENTICATED, ERROR_CODES.UNAUTHENTICATED)
        return ResponseHelper.error(error.status, str(error), error.code)
    if isinstance(error, EvSpotUnavailableError):
        return ResponseHelper.error(StatusCode.SERVICE_UNAVAILABLE, AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE)
    Logger.error("Unhandled error", {"err": error, "requestId": request_id})
    return ResponseHelper.error(StatusCode.INTERNAL_SERVER_ERROR, COMMON_MESSAGES.INTERNAL, ERROR_CODES.INTERNAL)
