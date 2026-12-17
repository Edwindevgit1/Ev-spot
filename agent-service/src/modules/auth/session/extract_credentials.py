"""
Picks the session this request is for and reads its access token, following the EV Spot server's own rules
(server/src/shared/utils/sessionRole.ts) but stricter, because the token is about to be relayed:

- X-Session-Role names the account: it must be an account id. "admin" is refused: the assistant is for drivers, and
  the admin session is never relayed.
- Without the header, the request must carry exactly one driver/owner access cookie. With several accounts signed in
  in one browser, guessing could act as the wrong person, so the request is refused instead.
- The token must look like a JWT, so it cannot inject other cookies into the relayed Cookie header.

This only reads the credentials. Whether they are valid, and whose they are, is decided by the EV Spot server.
"""

from urllib.parse import unquote

from src.shared.constants.error_codes import ERROR_CODES
from src.shared.constants.messages import AUTH_MESSAGES
from src.shared.constants.session import ACCESS_COOKIE, ACCOUNT_KEY, ADMIN_SESSION_KEY, JWT_SHAPE, MAX_TOKEN_LENGTH, access_cookie_name
from src.shared.constants.status_code import StatusCode
from src.shared.errors.app_error import AppError

from .upstream_credentials import UpstreamCredentials


def parse_cookies(header: str | None) -> dict[str, str]:
    """As the web app's server reads them: the first of a repeated name wins."""
    jar: dict[str, str] = {}
    for part in (header or "").split(";"):
        name, sep, value = part.partition("=")
        name, value = name.strip(), value.strip()
        if not sep or name in jar:
            continue
        if len(value) > 1 and value[0] == value[-1] == '"':
            value = value[1:-1]
        jar[name] = unquote(value)
    return jar


def _unauthenticated() -> AppError:
    return AppError(AUTH_MESSAGES.NOT_AUTHENTICATED, StatusCode.UNAUTHORIZED, ERROR_CODES.UNAUTHENTICATED)


def extract_credentials(session_header: str | None, cookies: dict[str, str] | None) -> UpstreamCredentials:
    jar = cookies or {}
    header = (session_header or "").strip()

    if header:
        if header == ADMIN_SESSION_KEY:
            raise AppError(AUTH_MESSAGES.DRIVERS_ONLY, StatusCode.FORBIDDEN, ERROR_CODES.FORBIDDEN)
        if not ACCOUNT_KEY.search(header):
            raise _unauthenticated()
        key = header
    else:
        keys = [m[1] for m in map(ACCESS_COOKIE.search, jar) if m]
        if len(keys) != 1:
            raise _unauthenticated()
        key = keys[0]

    token = jar.get(access_cookie_name(key))
    if not isinstance(token, str) or len(token) > MAX_TOKEN_LENGTH or not JWT_SHAPE.search(token):
        raise _unauthenticated()
    return UpstreamCredentials(key, token)
