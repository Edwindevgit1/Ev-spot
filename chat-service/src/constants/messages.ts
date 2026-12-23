export const AUTH_MESSAGES = {
  NOT_AUTHENTICATED: "Please log in.",
  ACCOUNT_BLOCKED: "This account has been blocked. Contact support if you think this is a mistake.",
  UPSTREAM_UNAVAILABLE: "This is not available right now. Try again in a moment.",
} as const;

export const CHAT_MESSAGES = {
  FETCHED: "Messages fetched.",
  OPENED: "Conversation ready.",
  SENT: "Message sent.",
  READ: "Marked as read.",
  NOT_FOUND: "Conversation not found.",
  CLOSED: "This booking is over, so no more messages can be sent.",
  EMPTY: "Write a message first.",
  TOO_LONG: "A message can be at most 1000 characters.",
} as const;

export const COMMON_MESSAGES = {
  VALIDATION_FAILED: "Please check the highlighted fields.",
  BAD_JSON: "Request body is not valid JSON.",
  TOO_LARGE: "Request is too large.",
  NOT_FOUND: "Not found.",
  RATE_LIMITED: "Too many attempts. Please wait a few minutes and try again.",
  INTERNAL: "Something went wrong. Please try again.",
} as const;
