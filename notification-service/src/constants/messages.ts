export const AUTH_MESSAGES = {
  NOT_AUTHENTICATED: "Please log in.",
  ACCOUNT_BLOCKED: "This account has been blocked. Contact support if you think this is a mistake.",
  SERVICE_KEY_INVALID: "This request could not be verified.",
  UPSTREAM_UNAVAILABLE: "This is not available right now. Try again in a moment.",
} as const;

export const NOTIFICATION_MESSAGES = {
  FETCHED: "Notifications fetched.",
  READ: "Marked as read.",
  ALL_READ: "All notifications marked as read.",
  NOT_FOUND: "Notification not found.",
  STORED: "Notification stored.",
  EMAIL_SENT: "Email sent.",
  EMAIL_NOT_SENT: "The email could not be sent.",
} as const;

export const COMMON_MESSAGES = {
  VALIDATION_FAILED: "Please check the highlighted fields.",
  BAD_JSON: "Request body is not valid JSON.",
  TOO_LARGE: "Request is too large.",
  NOT_FOUND: "Not found.",
  RATE_LIMITED: "Too many attempts. Please wait a few minutes and try again.",
  INTERNAL: "Something went wrong. Please try again.",
} as const;
