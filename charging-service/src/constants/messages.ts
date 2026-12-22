export const AUTH_MESSAGES = {
  NOT_AUTHENTICATED: "Please log in.",
  ACCOUNT_BLOCKED: "This account has been blocked. Contact support if you think this is a mistake.",
  ACCESS_DENIED: "You do not have access to this.",
  UPSTREAM_UNAVAILABLE: "This is not available right now. Try again in a moment.",
} as const;

export const CHARGING_MESSAGES = {
  CHARGER_KEY_INVALID: "This charger is not registered.",
  NO_SESSION: "No session has been started on this charger. The station starts it first.",
  NOT_CHARGING: "This charger is not recording a session.",
  REPORT_PENDING: "The last reading of this session is still being sent. Try again in a moment.",
  METER_BELOW_START: "The meter reading is lower than the one the session started with.",
  METER_TOO_HIGH: "The meter reading is too far above the one the session started with.",
  STARTED: "Charging recorded from now.",
  READING: "Reading recorded.",
  STOPPED: "Charging stopped.",
  FETCHED: "Charging record fetched.",
} as const;

export const COMMON_MESSAGES = {
  VALIDATION_FAILED: "Please check the highlighted fields.",
  BAD_JSON: "Request body is not valid JSON.",
  TOO_LARGE: "Request is too large.",
  NOT_FOUND: "Not found.",
  RATE_LIMITED: "Too many attempts. Please wait a few minutes and try again.",
  INTERNAL: "Something went wrong. Please try again.",
} as const;
