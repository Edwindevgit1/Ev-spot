"""
The driver a request is for, as the EV Spot server confirmed it (GET /auth/me) during this request.
`user_id` and `role` come only from that answer: never from the request body, a query, or the language model.
"""

from dataclasses import dataclass, field

from .upstream_credentials import UpstreamCredentials


@dataclass(frozen=True)
class DriverSession:
    user_id: str
    role: str
    name: str | None
    credentials: UpstreamCredentials = field(repr=False)  # calls the EV Spot server as this driver. Never serialised
