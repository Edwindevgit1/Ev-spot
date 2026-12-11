/**
 * How long a claimed approval may run before it is presumed lost (the request died or hung). The approval itself is bounded
 * well inside this: revalidation plus one POST /bookings with its own 15 s timeout. After it, the action becomes
 * outcome_unknown on the driver's next read and is reconciled against EV Spot, never sent again.
 */
export const ACTION_CLAIM_LEASE_MS = 60_000;

/** The approval deadline of a proposal made at `now`, from ACTION_TTL_SECONDS. */
export const actionExpiry = (now: Date, ttlSeconds: number): Date => new Date(now.getTime() + ttlSeconds * 1000);
