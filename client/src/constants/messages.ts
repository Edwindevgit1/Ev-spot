/** UI text. Messages from the server (AppError) are shown as they arrive. */
export const AUTH_MESSAGES = {
  NETWORK: "Could not reach the server. Check your connection and try again.",
  GENERIC: "Something went wrong. Please try again.",
  LOGIN_FAILED: "Could not log in. Try again.",
  WELCOME_BACK: "Welcome back",
  /** The server's code for a blocked account. */
  ACCOUNT_BLOCKED_CODE: "ACCOUNT_BLOCKED",
  /** Station owners get a status-specific welcome. {name} is their first name. */
  OWNER_WELCOME_PENDING: "Welcome, {name}. Your owner account is waiting for admin review.",
  OWNER_WELCOME_APPROVED: "Welcome, {name}. Take a subscription plan to list your charging stations.",
  OWNER_WELCOME_REJECTED: "Welcome, {name}. Your owner request was not approved, but you can still use EV Spot as a driver.",
  SIGNUP_FAILED: "Could not create your account. Try again.",
  EMAIL_VERIFIED: "Email verified. You can log in now.",
  PASSWORD_CHANGED: "Password changed. Log in with your new password.",
  PASSWORD_UPDATED: "Your password has been updated.",
  PASSWORD_SET: "Password set. You can now log in with your email and password.",
  RESET_SESSION_EXPIRED: "Your reset session expired. Start again.",
  GOOGLE_FAILED: "Could not sign in with Google. Try again.",
  GOOGLE_NOT_CONFIGURED: "Google sign-in is not set up yet.",
  GOOGLE_OWNER_NEEDS_EMAIL: "Station owners sign up with email, because we need a mobile number for each station.",
  OWNER_REVIEW_NOTE: "An admin reviews owner accounts before you can list stations. You can still log in while you wait.",
} as const;

/** Field-level validation text. Same wording as the server's FIELD_MESSAGES, so both sides say the same thing. */
export const FIELD_MESSAGES = {
  NAME_REQUIRED: "Enter your name.",
  NAME_TOO_LONG: "Name is too long.",
  EMAIL_REQUIRED: "Enter your email address.",
  EMAIL_INVALID: "Enter a valid email address.",
  PASSWORD_REQUIRED: "Enter your password.",
  PASSWORD_TOO_SHORT: "Use at least 8 characters.",
  PASSWORD_TOO_LONG: "Password is too long (72 bytes at most).",
  CONFIRM_REQUIRED: "Confirm your password.",
  PASSWORD_MISMATCH: "Passwords do not match.",
  PHONE_REQUIRED: "Enter your mobile number.",
  PHONE_INVALID: "Enter a valid mobile number (10 to 15 digits).",
  TERMS_REQUIRED: "You must accept the terms and conditions.",
  CODE_INVALID: "Enter the 6-digit code from your email.",
} as const;
