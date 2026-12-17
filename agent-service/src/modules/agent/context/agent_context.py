"""
What the web app sends with each agent request, besides the text. Hints only, never authority:
- selectedCarId: the car the map shows as selected. Used only if GET /cars, with the driver's own session, lists it.
- selectedStationId: an id selects that station; null clears the selection; left out changes nothing.
- location: the browser's position, the origin for distances. The EV Spot server computes them.
Who the driver is never comes from here: that is the verified session.
"""

from pydantic import Field

from src.shared.middlewares.validate_middleware import ObjectIdStr, Strict


class Location(Strict):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    accuracyM: float = Field(None, ge=0, le=100_000)  # type: ignore[assignment]


class AgentContext(Strict):
    selectedCarId: ObjectIdStr = None  # type: ignore[assignment]
    # Explicit null is meaningful here (nothing is selected); see model_fields_set.
    selectedStationId: ObjectIdStr | None = None
    location: Location = None  # type: ignore[assignment]
