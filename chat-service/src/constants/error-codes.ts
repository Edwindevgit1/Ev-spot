/** Stable machine-readable codes returned in `code`. The web app branches on these. */
export const ERROR_CODES = {
  VALIDATION: "VALIDATION",
  UNAUTHENTICATED: "UNAUTHENTICATED",
  RATE_LIMITED: "RATE_LIMITED",
  NOT_FOUND: "NOT_FOUND",
  ACCOUNT_BLOCKED: "ACCOUNT_BLOCKED",
  BAD_JSON: "BAD_JSON",
  UPSTREAM_UNAVAILABLE: "UPSTREAM_UNAVAILABLE",
  /** The booking or walk-in is over: its messages can be read, but no more are sent. */
  CHAT_CLOSED: "CHAT_CLOSED",
  INTERNAL: "INTERNAL",
} as const;
