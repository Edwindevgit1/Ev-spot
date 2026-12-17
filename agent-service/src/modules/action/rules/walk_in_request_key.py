"""
The idempotency key a walk-in action is sent to EV Spot with. A pure function of two immutable fields of the stored action,
its own id and its driver's id, so it exists before anything is sent and is the same for the first approval, a retry, a
lost-claim recovery, a reconciliation and a restart. It is unique per action and driver, cannot collide with a booking's key
(the plain action id), and is not the action's public id.
"""

import hashlib
from typing import Any

from src.shared.utils.js import rx

# What EV Spot's POST /walk-ins accepts as a clientRequestId.
WALK_IN_REQUEST_KEY_PATTERN = rx(r"^[A-Za-z0-9-]{16,64}$", "")


def walk_in_request_key(action: dict[str, Any]) -> str:
    return hashlib.sha256(f"walk-in:{action['driverId']}:{action['_id']}".encode()).hexdigest()
