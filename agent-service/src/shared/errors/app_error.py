class AppError(Exception):
    """The one error type for expected failures. `code` is stable and machine-readable; `errors` maps fields to messages."""

    def __init__(self, message: str, status_code: int = 400, code: str | None = None, errors: dict[str, str] | None = None):
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.code = code
        self.errors = errors
