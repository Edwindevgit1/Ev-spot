"""Gives every request an id, returned in X-Request-Id and sent on to the EV Spot server, so one turn can be traced."""

import uuid

from src.shared.utils.js import rx

# A caller-supplied id is kept only if it is short and plain; otherwise a new one is made.
_SAFE_ID = rx(r"^[A-Za-z0-9._-]{8,64}$", "")


def request_id_from(incoming: str | None) -> str:
    return incoming if incoming and _SAFE_ID.search(incoming) else str(uuid.uuid4())
