"""
The agent's routes. The web app reaches them as /api/agent/<route>: the Vite dev proxy (and the production reverse
proxy) strips /api/agent. And the EV Spot server endpoints this service calls.
"""

from urllib.parse import quote


class ROUTES:
    HEALTH = "/health"
    READY = "/ready"
    SESSION = "/session"
    CONVERSATIONS = "/conversations"


# The only routes that answer without a driver session: probes for the orchestrator.
PUBLIC_ROUTES = (ROUTES.HEALTH, ROUTES.READY)


def _part(value: str) -> str:
    return quote(value, safe="!'()*")


class EVSPOT_ROUTES:
    HEALTH = "/health"
    AUTH_ME = "/auth/me"
    CARS = "/cars"
    CHARGER_AVAILABILITY = "/map/stations/availability"
    BOOKING_SLOTS = "/bookings/slots"
    BOOKINGS = "/bookings"
    WALK_INS = "/walk-ins"
    BOOKING_QUOTE = "/bookings/quote"
    WALLET = "/wallet"
    ROUTE = "/map/route"

    @staticmethod
    def nearby_stations(car_id: str) -> str:
        return f"/cars/{_part(car_id)}/nearby-stations"

    @staticmethod
    def booking_request_close(client_request_id: str) -> str:
        return f"/bookings/requests/{_part(client_request_id)}/close"


# Header carrying the agent key to the EV Spot server.
AGENT_KEY_HEADER = "x-evspot-agent-key"
