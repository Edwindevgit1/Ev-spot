"""
One driver's access token, read from their own request, and the account key it belongs to. It lets this service call
the EV Spot server as that driver, so the server's own checks (session, account, role, ownership, blocking, every
business rule) apply exactly as they do for the web app.

- Only the access cookie is ever relayed. The refresh token never leaves the browser's call to the EV Spot server.
- The token is a private field: it is not in repr, str or vars-based serialisation, so logging cannot reveal it.
- It lives for one request. It is never stored in the database.
"""

from src.shared.constants.session import SESSION_ROLE_HEADER, access_cookie_name


class UpstreamCredentials:
    __slots__ = ("session_key", "__access_token")

    def __init__(self, session_key: str, access_token: str):
        self.session_key = session_key  # the account id named in X-Session-Role (or the only session cookie present)
        self.__access_token = access_token

    def headers(self) -> dict[str, str]:
        """The headers that authenticate one call to the EV Spot server as this driver, exactly as the web app would."""
        return {"cookie": f"{access_cookie_name(self.session_key)}={self.__access_token}", SESSION_ROLE_HEADER: self.session_key}

    def __repr__(self) -> str:
        return f"UpstreamCredentials(session_key={self.session_key!r}, access_token=[redacted])"
