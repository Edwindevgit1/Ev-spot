/**
 * Retention. A conversation, its messages and its tool records are kept for CONVERSATION_RETENTION_DAYS after the
 * conversation's last activity: every turn moves all three `expiresAt` forward together, and MongoDB's TTL monitor
 * deletes them afterwards.
 *
 * TTL deletion is asynchronous (the monitor runs about once a minute and can fall behind), so an expired document can
 * still exist for a while. Every read therefore also filters on `expiresAt > now`: once expired, a record is treated as
 * gone even before MongoDB removes it.
 */
export const DAY_MS = 86_400_000;
export const expiryFrom = (now: Date, retentionDays: number): Date => new Date(now.getTime() + retentionDays * DAY_MS);
export const notExpired = (now: Date = new Date()) => ({ expiresAt: { $gt: now } });

/** A conversation is closed to new turns at this many messages; the driver starts a new one. Keeps history and prompts bounded. */
export const MAX_MESSAGES_PER_CONVERSATION = 200;
/** Live conversations one driver may have at once. */
export const MAX_CONVERSATIONS_PER_DRIVER = 50;
/** Result positions remembered for "the second one". Matches the most a tool shows. */
export const MAX_REMEMBERED_RESULTS = 20;
