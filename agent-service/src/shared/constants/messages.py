"""Driver-facing messages of the HTTP API."""


class COMMON_MESSAGES:
    NOT_FOUND = "Not found."
    INTERNAL = "Something went wrong. Please try again."
    BAD_JSON = "The request body is not valid JSON."
    TOO_LARGE = "Request is too large."
    RATE_LIMITED = "Too many requests. Please wait a moment and try again."
    LIVE = "EV Spot agent service is live"
    READY = "EV Spot agent service is ready"
    NOT_READY = "EV Spot agent service is not ready"


class CONVERSATION_MESSAGES:
    CREATED = "Conversation started"
    FETCHED = "Conversations fetched"
    FOUND = "Conversation fetched"
    DELETED = "Conversation deleted"
    ANSWERED = "Answered"
    STATION_SELECTED = "Station selected"
    NOT_FOUND = "Conversation not found."
    BUSY = "Still working on your last message. Please wait a moment."
    CLOSED = "This conversation is full. Please start a new one."
    TOO_MANY = "You have too many conversations. Delete an old one first."
    LLM_UNAVAILABLE = "The assistant is unavailable right now. You can still find stations on the map."
    STATION_UNAVAILABLE = "That station can't be used right now."


class ACTION_MESSAGES:
    PROPOSED = "Booking request ready for review"
    WALK_IN_PROPOSED = "Walk-in request ready for review"
    WALK_IN_APPROVED = "Walk-in approval handled"
    WALK_IN_CAR_NOT_FOUND = "That car can't be used for a walk-in. Add its battery size in My cars, or pick another car."
    WALK_IN_STATION_NOT_FOUND = "That station can't take walk-in requests right now."
    WALK_IN_STATION_CLOSED = "The owner reports this station as busy or offline, so it is not taking walk-ins right now."
    WALK_IN_CONNECTOR_MISMATCH = "This station has no charger that fits your car's connector."
    WALK_IN_ALREADY_ACTIVE = "You already have a walk-in in progress. Finish or cancel it first: it is on the map."
    IN_PROGRESS = "A booking request in this conversation is still being processed. Please wait for it to finish."
    DELETE_BLOCKED = "A booking request in this conversation is still being processed, so it can't be deleted yet. Try again shortly."
    SLOT_UNAVAILABLE = "That slot is no longer available. Please pick another one."
    CAR_NOT_FOUND = "That car can't be used for booking. Add its battery size in My cars, or pick another car."
    STATION_NOT_FOUND = "That station can't be booked right now."
    APPROVED = "Booking request processed"
    REJECTED = "Booking request rejected"
    NOT_FOUND = "Booking request not found."
    CHANGED = "The booking details changed. Please review the request again."
    NOT_PENDING = "This booking request can no longer be approved. Please review a new one."
    NOT_REJECTABLE = "This booking request can no longer be rejected."


class AUTH_MESSAGES:
    NOT_AUTHENTICATED = "Please sign in to continue."
    DRIVERS_ONLY = "The charging assistant is available to drivers only."
    SESSION_CHECKED = "Session verified"
    UPSTREAM_UNAVAILABLE = "EV Spot is not reachable right now. Please try again shortly."
