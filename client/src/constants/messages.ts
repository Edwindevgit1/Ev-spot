/** UI text. Messages from the server (AppError) are shown as they arrive. */
export const AUTH_MESSAGES = {
  NETWORK: "Could not reach the server. Check your connection and try again.",
  GENERIC: "Something went wrong. Please try again.",
  LOGIN_FAILED: "Could not log in. Try again.",
  SIGNUP_FAILED: "Could not create your account. Try again.",
  GOOGLE_PENDING: "Google sign-in will work once it is connected to the Authentication service. Use email and password for now.",
  GOOGLE_PENDING_SIGNUP: "Google sign-up will work once it is connected to the Authentication service. Use email and password for now.",
  OWNER_REVIEW_NOTE: "An admin reviews owner accounts before you can list stations. You can still log in while you wait.",
} as const;
