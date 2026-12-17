"""
The verified driver of a request, or 401/403/503. Every driver route uses it.
Nothing after it may read a user id from anywhere else.
"""

from collections.abc import Mapping
from typing import Any

from src.shared.constants.session import SESSION_ROLE_HEADER

from ..session.driver_session import DriverSession
from ..session.extract_credentials import extract_credentials, parse_cookies


async def authenticate_driver(auth: Any, headers: Mapping[str, str], request_id: str) -> DriverSession:
    credentials = extract_credentials(headers.get(SESSION_ROLE_HEADER), parse_cookies(headers.get("cookie")))
    return await auth.verify(credentials, request_id)
