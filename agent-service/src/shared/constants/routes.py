"""
The agent's routes. The web app reaches them as /api/agent/<route>: the API gateway strips /api/agent. And the EV Spot
endpoints this service calls.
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
    STATIONS = "/map/stations"
    FAVORITES = "/favorites"

    @staticmethod
    def nearby_stations(car_id: str) -> str:
        return f"/cars/{_part(car_id)}/nearby-stations"

    @staticmethod
    def booking_request_close(client_request_id: str) -> str:
        return f"/bookings/requests/{_part(client_request_id)}/close"


# What the booking service serves; then the wallet and station services'; everything else is the user service's (the
# gateway splits them the same way).
BOOKING_SERVICE_PATHS = (EVSPOT_ROUTES.BOOKINGS, EVSPOT_ROUTES.WALK_INS, EVSPOT_ROUTES.CHARGER_AVAILABILITY)
# What the wallet service serves.
WALLET_SERVICE_PATHS = (EVSPOT_ROUTES.WALLET,)


def is_station_path(path: str) -> bool:
    """Directions, and a car's nearby chargers (the rest of /cars is the user service's)."""
    return path in (EVSPOT_ROUTES.ROUTE, EVSPOT_ROUTES.STATIONS, EVSPOT_ROUTES.FAVORITES) or (path.startswith(f"{EVSPOT_ROUTES.CARS}/") and path.endswith("/nearby-stations"))


# Header carrying the agent key to the EV Spot services.
AGENT_KEY_HEADER = "x-evspot-agent-key"
