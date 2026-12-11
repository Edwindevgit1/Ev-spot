/**
 * Stable machine-readable codes returned in `code`. The ones shared with the EV Spot server (UNAUTHENTICATED,
 * FORBIDDEN, ACCOUNT_BLOCKED, RATE_LIMITED, ...) have the same spelling, so the web app's existing handling applies:
 * a 403 ACCOUNT_BLOCKED signs the tab out, a 401 refreshes the session and retries.
 */
export const ERROR_CODES = {
  VALIDATION: "VALIDATION",
  BAD_JSON: "BAD_JSON",
  UNAUTHENTICATED: "UNAUTHENTICATED",
  FORBIDDEN: "FORBIDDEN",
  ACCOUNT_BLOCKED: "ACCOUNT_BLOCKED",
  RATE_LIMITED: "RATE_LIMITED",
  NOT_FOUND: "NOT_FOUND",
  /** The EV Spot server could not be reached, timed out, or failed. */
  UPSTREAM_UNAVAILABLE: "UPSTREAM_UNAVAILABLE",
  /** The language model could not be reached, timed out, or gave an unusable reply. */
  LLM_UNAVAILABLE: "LLM_UNAVAILABLE",
  NOT_READY: "NOT_READY",
  /** Another turn of this conversation is still running. */
  CONVERSATION_BUSY: "CONVERSATION_BUSY",
  /** The conversation reached its message limit; start a new one. */
  CONVERSATION_CLOSED: "CONVERSATION_CLOSED",
  TOO_MANY_CONVERSATIONS: "TOO_MANY_CONVERSATIONS",
  /** A booking request in this conversation is being approved, or its outcome is still being checked. */
  ACTION_IN_PROGRESS: "ACTION_IN_PROGRESS",
  /** The requested slot is not in EV Spot's current list of free slots. */
  SLOT_UNAVAILABLE: "SLOT_UNAVAILABLE",
  /** The action can no longer be approved or rejected (it expired, was rejected, superseded or cancelled). */
  ACTION_NOT_PENDING: "ACTION_NOT_PENDING",
  /** The approval named different booking details than the proposal holds. */
  ACTION_CHANGED: "ACTION_CHANGED",
  /** The driver already has a walk-in in progress at EV Spot (it allows one per driver). Spelled as the EV Spot server's own code. */
  ALREADY_ACTIVE: "ALREADY_ACTIVE",
  INTERNAL: "INTERNAL",
} as const;
export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];
