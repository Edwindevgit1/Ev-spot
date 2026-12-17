from datetime import datetime, timedelta

# How long a claimed approval may run before it is presumed lost (the request died or hung). The approval itself is bounded
# well inside this: revalidation plus one POST /bookings with its own 15 s timeout. After it, the action becomes
# outcome_unknown on the driver's next read and is reconciled against EV Spot, never sent again.
ACTION_CLAIM_LEASE_MS = 60_000


def action_expiry(now: datetime, ttl_seconds: int) -> datetime:
    """The approval deadline of a proposal made at `now`, from ACTION_TTL_SECONDS."""
    return now + timedelta(seconds=ttl_seconds)
