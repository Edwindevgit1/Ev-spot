/** Stable machine-readable codes returned in `code`. The frontend may branch on these. */
export const ERROR_CODES = {
  VALIDATION: "VALIDATION",
  EMAIL_TAKEN: "EMAIL_TAKEN",
  INVALID_CREDENTIALS: "INVALID_CREDENTIALS",
  UNAUTHENTICATED: "UNAUTHENTICATED",
  FORBIDDEN: "FORBIDDEN",
  RATE_LIMITED: "RATE_LIMITED",
  NOT_FOUND: "NOT_FOUND",
  EMAIL_NOT_VERIFIED: "EMAIL_NOT_VERIFIED",
  ACCOUNT_BLOCKED: "ACCOUNT_BLOCKED",
  INVALID_OTP: "INVALID_OTP",
  OTP_EXPIRED: "OTP_EXPIRED",
  OTP_ATTEMPTS_EXCEEDED: "OTP_ATTEMPTS_EXCEEDED",
  RESEND_COOLDOWN: "RESEND_COOLDOWN",
  RESET_SESSION_INVALID: "RESET_SESSION_INVALID",
  CURRENT_PASSWORD_WRONG: "CURRENT_PASSWORD_WRONG",
  NO_PASSWORD_YET: "NO_PASSWORD_YET",
  GOOGLE_NOT_CONFIGURED: "GOOGLE_NOT_CONFIGURED",
  GOOGLE_AUTH_FAILED: "GOOGLE_AUTH_FAILED",
  GOOGLE_OWNER_NEEDS_EMAIL: "GOOGLE_OWNER_NEEDS_EMAIL",
  NO_ROUTE: "NO_ROUTE",
  ROUTING_UNAVAILABLE: "ROUTING_UNAVAILABLE",
  BAD_JSON: "BAD_JSON",
  INSUFFICIENT_BALANCE: "INSUFFICIENT_BALANCE",
  SLOT_TAKEN: "SLOT_TAKEN",
  STATION_OFFLINE: "STATION_OFFLINE",
  STATION_BUSY: "STATION_BUSY",
  DRIVER_ALREADY_BOOKED: "DRIVER_ALREADY_BOOKED",
  /** The same clientRequestId was sent with a different booking request. */
  IDEMPOTENCY_KEY_REUSED: "IDEMPOTENCY_KEY_REUSED",
  /** The same clientRequestId is being processed right now. Repeat the same request in a moment. */
  REQUEST_IN_PROGRESS: "REQUEST_IN_PROGRESS",
  /** The booking request key was closed for good (no booking was made under it); make a new request. */
  REQUEST_CLOSED: "REQUEST_CLOSED",
  /** The driver already has a walk-in in progress (requested, accepted, charging or awaiting payment). */
  ALREADY_ACTIVE: "ALREADY_ACTIVE",
  PLAN_UNAVAILABLE: "PLAN_UNAVAILABLE",
  SWITCH_BLOCKED: "SWITCH_BLOCKED",
  PRICE_CHANGED: "PRICE_CHANGED",
  PAYMENTS_NOT_CONFIGURED: "PAYMENTS_NOT_CONFIGURED",
  INVALID_SIGNATURE: "INVALID_SIGNATURE",
  SUBSCRIPTION_CONFLICT: "SUBSCRIPTION_CONFLICT",
  PAYMENT_NOT_APPLIED: "PAYMENT_NOT_APPLIED",
  PAYMENT_ID_USED: "PAYMENT_ID_USED",
  SUBSCRIPTION_REQUIRED: "SUBSCRIPTION_REQUIRED",
  /** X-EvSpot-Agent-Key was sent but is not the agent service's key. */
  AGENT_KEY_INVALID: "AGENT_KEY_INVALID",
  /** X-EvSpot-Service-Key is missing or wrong on a call to /internal/*. */
  SERVICE_KEY_INVALID: "SERVICE_KEY_INVALID",
  /** The energy amount changed (an owner correction) after the driver was shown it. Nothing was taken; show the new amount. */
  AMOUNT_CHANGED: "AMOUNT_CHANGED",
  /** A payment attempt holds the session, so it cannot be corrected or written off now. */
  PAYMENT_IN_PROGRESS: "PAYMENT_IN_PROGRESS",
  /** The owner has already corrected this session's energy the most times allowed. */
  CORRECTION_LIMIT_REACHED: "CORRECTION_LIMIT_REACHED",
  UPSTREAM_UNAVAILABLE: "UPSTREAM_UNAVAILABLE",
  INTERNAL: "INTERNAL",
} as const;
