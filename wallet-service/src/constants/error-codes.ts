/** Stable machine-readable codes returned in `code`. The web app and the other services branch on these. */
export const ERROR_CODES = {
  VALIDATION: "VALIDATION",
  UNAUTHENTICATED: "UNAUTHENTICATED",
  FORBIDDEN: "FORBIDDEN",
  RATE_LIMITED: "RATE_LIMITED",
  NOT_FOUND: "NOT_FOUND",
  ACCOUNT_BLOCKED: "ACCOUNT_BLOCKED",
  BAD_JSON: "BAD_JSON",
  UPSTREAM_UNAVAILABLE: "UPSTREAM_UNAVAILABLE",
  INSUFFICIENT_BALANCE: "INSUFFICIENT_BALANCE",
  SERVICE_KEY_INVALID: "SERVICE_KEY_INVALID",
  /** The balances from before this service existed have not been brought over yet. */
  NOT_IMPORTED: "NOT_IMPORTED",
  INTERNAL: "INTERNAL",
} as const;
