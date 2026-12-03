/** UI text. Messages from the server (AppError) are shown as they arrive. */
export const AUTH_MESSAGES = {
  NETWORK: "Could not reach the server. Check your connection and try again.",
  GENERIC: "Something went wrong. Please try again.",
  LOGIN_FAILED: "Could not log in. Try again.",
} as const;
