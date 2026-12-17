from typing import Protocol

from ..session.driver_session import DriverSession
from ..session.upstream_credentials import UpstreamCredentials


class IDriverAuthService(Protocol):
    async def verify(self, credentials: UpstreamCredentials, request_id: str | None = None) -> DriverSession:
        """Asks the EV Spot server who these credentials belong to. Resolves only for a signed-in, unblocked driver."""
        ...
