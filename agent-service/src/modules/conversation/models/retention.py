"""
Retention. A conversation, its messages and its tool records are kept for CONVERSATION_RETENTION_DAYS after the last
activity: every turn moves all three `expiresAt` forward together, and MongoDB's TTL monitor deletes them afterwards.
TTL deletion is asynchronous, so every read also filters on `expiresAt > now`.
"""

from datetime import datetime, timedelta
from typing import Any

from src.shared.utils.js import now_utc


def expiry_from(now: datetime, retention_days: int) -> datetime:
    return now + timedelta(days=retention_days)


def not_expired(now: datetime | None = None) -> dict[str, Any]:
    return {"expiresAt": {"$gt": now or now_utc()}}


# A conversation is closed to new turns at this many messages; the driver starts a new one.
MAX_MESSAGES_PER_CONVERSATION = 200
# Live conversations one driver may have at once.
MAX_CONVERSATIONS_PER_DRIVER = 50
