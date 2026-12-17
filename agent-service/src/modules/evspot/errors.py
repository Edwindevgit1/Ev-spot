class EvSpotApiError(Exception):
    """The EV Spot server answered with a client error (4xx). Its message and code are safe to act on."""

    def __init__(self, status: int, code: str | None, message: str):
        super().__init__(message)
        self.status = status
        self.code = code


class EvSpotUnavailableError(Exception):
    """The EV Spot server could not be reached, took too long, failed (5xx), or sent something not of its API shape."""

    def __init__(self, reason: str, status: int | None = None):
        super().__init__(f"EV Spot server unavailable ({reason}{f' {status}' if status else ''})")
        self.reason = reason  # "timeout" | "network" | "server_error" | "bad_response"
        self.status = status
