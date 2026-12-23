/** The same codes and messages as the services send: the web app branches on the codes and shows the messages. */
export const ERROR_CODES = {
  UNAUTHENTICATED: "UNAUTHENTICATED",
  FORBIDDEN: "FORBIDDEN",
  RATE_LIMITED: "RATE_LIMITED",
  NOT_FOUND: "NOT_FOUND",
  BAD_REQUEST: "BAD_REQUEST",
  TOO_LARGE: "TOO_LARGE",
  UPSTREAM_UNAVAILABLE: "UPSTREAM_UNAVAILABLE",
  UPSTREAM_TIMEOUT: "UPSTREAM_TIMEOUT",
  INTERNAL: "INTERNAL",
} as const;
export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export const MESSAGES = {
  NOT_AUTHENTICATED: "Please log in.",
  ACCESS_DENIED: "You do not have access to this.",
  RATE_LIMITED: "Too many attempts. Please wait a few minutes and try again.",
  NOT_FOUND: "Not found.",
  BAD_ADDRESS: "This address is not valid.",
  TOO_LARGE: "Request is too large.",
  UPSTREAM_UNAVAILABLE: "This is not available right now. Try again in a moment.",
  UPSTREAM_TIMEOUT: "This is taking too long. Try again in a moment.",
  INTERNAL: "Something went wrong. Please try again.",
} as const;
