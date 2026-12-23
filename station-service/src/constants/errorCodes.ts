/** Stable machine-readable codes returned in `code`. The web app branches on these. */
export const ERROR_CODES = {
  VALIDATION: "VALIDATION",
  UNAUTHENTICATED: "UNAUTHENTICATED",
  FORBIDDEN: "FORBIDDEN",
  RATE_LIMITED: "RATE_LIMITED",
  NOT_FOUND: "NOT_FOUND",
  ACCOUNT_BLOCKED: "ACCOUNT_BLOCKED",
  BAD_JSON: "BAD_JSON",
  UPSTREAM_UNAVAILABLE: "UPSTREAM_UNAVAILABLE",
  NO_ROUTE: "NO_ROUTE",
  ROUTING_UNAVAILABLE: "ROUTING_UNAVAILABLE",
  /** X-EvSpot-Agent-Key was sent but is not the agent service's key. */
  AGENT_KEY_INVALID: "AGENT_KEY_INVALID",
  /** X-EvSpot-Service-Key is missing or wrong on a call to /internal/*. */
  SERVICE_KEY_INVALID: "SERVICE_KEY_INVALID",
  INTERNAL: "INTERNAL",
} as const;
