/** Stable machine-readable codes returned in `code`. The web app and chargers branch on these. */
export const ERROR_CODES = {
  VALIDATION: "VALIDATION",
  UNAUTHENTICATED: "UNAUTHENTICATED",
  FORBIDDEN: "FORBIDDEN",
  RATE_LIMITED: "RATE_LIMITED",
  NOT_FOUND: "NOT_FOUND",
  ACCOUNT_BLOCKED: "ACCOUNT_BLOCKED",
  BAD_JSON: "BAD_JSON",
  UPSTREAM_UNAVAILABLE: "UPSTREAM_UNAVAILABLE",
  INTERNAL: "INTERNAL",
  /** The charger key is missing or unknown. */
  CHARGER_KEY_INVALID: "CHARGER_KEY_INVALID",
  /** Nobody has started a session on this charger. */
  NO_SESSION: "NO_SESSION",
  /** The charger sent a reading or a stop, and it is not recording a session. */
  NOT_CHARGING: "NOT_CHARGING",
  /** The session's last reading has not reached the booking service yet. */
  REPORT_PENDING: "REPORT_PENDING",
  /** The meter register is below the reading the session started with, or impossibly far above it. */
  METER_INVALID: "METER_INVALID",
} as const;
