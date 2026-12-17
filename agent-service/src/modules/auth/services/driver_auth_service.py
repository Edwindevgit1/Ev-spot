"""
Authenticates a driver by asking the auth service (auth-service/), on every request, through its GET /auth/me.

The auth service verifies the token's signature and expiry and re-reads the account (so a block or a role change
applies at once). This service never sees the JWT secret and never decodes the token itself: there is one place that
decides who is signed in, and it is the auth service.
"""

from typing import Any

from pydantic import Field, ValidationError

from src.modules.evspot.errors import EvSpotApiError, EvSpotUnavailableError
from src.shared.constants.error_codes import ERROR_CODES
from src.shared.constants.messages import AUTH_MESSAGES
from src.shared.constants.routes import EVSPOT_ROUTES
from src.shared.constants.session import ACCOUNT_KEY, DRIVER_ROLE
from src.shared.constants.status_code import StatusCode
from src.shared.errors.app_error import AppError
from src.shared.middlewares.validate_middleware import Lenient
from src.shared.utils.logger import ILogger

from ..session.driver_session import DriverSession
from ..session.upstream_credentials import UpstreamCredentials


class _User(Lenient):
    """The part of GET /auth/me this service reads. Email and phone are not kept."""

    id: str
    role: str
    name: str = Field(None)  # type: ignore[assignment]


class _Me(Lenient):
    user: _User


def _upstream_unavailable() -> AppError:
    return AppError(AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE)


def _unauthenticated() -> AppError:
    return AppError(AUTH_MESSAGES.NOT_AUTHENTICATED, StatusCode.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED)


class DriverAuthService:
    def __init__(self, evspot: Any, logger: ILogger):
        self._evspot = evspot
        self._logger = logger

    async def verify(self, credentials: UpstreamCredentials, request_id: str | None = None) -> DriverSession:
        try:
            data = await self._evspot.request(EVSPOT_ROUTES.AUTH_ME, credentials=credentials, request_id=request_id)
        except Exception as e:
            raise self._to_app_error(e) from None

        try:
            user = _Me.model_validate(data).user
            if not ACCOUNT_KEY.search(user.id):
                raise ValueError
        except (ValidationError, ValueError):
            self._logger.error("The auth service's /auth/me answered in an unexpected shape", {"requestId": request_id})
            raise _upstream_unavailable() from None

        # The cookie is named after its account. A token for one account under another account's name is refused, so a
        # request can only ever act as the account it says it is.
        if user.id != credentials.session_key:
            self._logger.warn("Session key does not match the token's account", {"requestId": request_id})
            raise _unauthenticated()
        if user.role != DRIVER_ROLE:
            raise AppError(AUTH_MESSAGES.DRIVERS_ONLY, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN)
        return DriverSession(user.id, DRIVER_ROLE, user.name, credentials)

    def _to_app_error(self, e: Exception) -> AppError:
        """The auth service's answer, in the codes the web app already handles."""
        if isinstance(e, EvSpotApiError):
            if e.status == StatusCode.FORBIDDEN and e.code == ERROR_CODES.ACCOUNT_BLOCKED:
                return AppError(str(e), StatusCode.FORBIDDEN, ERROR_CODES.ACCOUNT_BLOCKED)
            if e.status == StatusCode.FORBIDDEN:
                return AppError(AUTH_MESSAGES.DRIVERS_ONLY, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN)
            if e.status == StatusCode.TOO_MANY_REQUESTS:
                return AppError(str(e), StatusCode.TOO_MANY_REQUESTS, ERROR_CODES.RATE_LIMITED)
            # 401 (expired or invalid token) and anything else: the web app refreshes the session and tries once more.
            return _unauthenticated()
        if isinstance(e, EvSpotUnavailableError):
            self._logger.warn("Auth service unavailable while verifying a session", {"reason": e.reason, "status": getattr(e, "status", None)})
        else:
            self._logger.error("Unexpected error while verifying a session", e)
        return _upstream_unavailable()
