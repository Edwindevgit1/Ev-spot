export const AUTH_MESSAGES = {
  REGISTER_SUCCESS: "Account created. Enter the 6-digit code we emailed you.",
  EMAIL_VERIFIED: "Email verified. You can log in now.",
  CODE_SENT: "If an unverified account exists for this email, a new code is on its way.",
  LOGIN_SUCCESS: "Logged in.",
  LOGOUT_SUCCESS: "Logged out.",
  USER_FETCHED_SUCCESS: "User fetched.",
  TOKEN_REFRESHED: "Session refreshed.",

  EMAIL_ALREADY_EXISTS: "An account with this email already exists. Try logging in.",
  /** One message for a wrong password, an unknown email and a wrong role, so nothing leaks. */
  INVALID_CREDENTIALS: "Email or password is incorrect.",
  NOT_AUTHENTICATED: "Please log in.",
  REFRESH_FAILED: "Please log in again.",
  ACCESS_DENIED: "You do not have access to this.",
  USER_NOT_FOUND: "User not found.",
  EMAIL_NOT_VERIFIED: "Verify your email before logging in.",
  INVALID_OTP: "That code is not right. Check the email and try again.",
  OTP_EXPIRED: "That code has expired. Request a new one.",
  OTP_ATTEMPTS_EXCEEDED: "Too many wrong codes. Request a new one.",
  RESEND_COOLDOWN: "Please wait before requesting another code.",
  GOOGLE_NOT_CONFIGURED: "Google sign-in is not set up on the server yet.",
  GOOGLE_AUTH_FAILED: "Google sign-in did not work. Try again.",
  GOOGLE_NO_ACCOUNT: "No account uses this Google account yet. Sign up with Google first.",
  GOOGLE_EMAIL_NOT_VERIFIED: "Your Google account email is not verified. Verify it with Google and try again.",
  GOOGLE_OWNER_NEEDS_EMAIL: "Station owners sign up with email, because we need a mobile number for each station.",
} as const;

export const COMMON_MESSAGES = {
  VALIDATION_FAILED: "Please check the highlighted fields.",
  BAD_JSON: "Request body is not valid JSON.",
  NOT_FOUND: "Not found.",
  RATE_LIMITED: "Too many attempts. Please wait a few minutes and try again.",
  INTERNAL: "Something went wrong. Please try again.",
} as const;

export const FIELD_MESSAGES = {
  NAME_REQUIRED: "Enter your name.",
  NAME_TOO_LONG: "Name is too long.",
  EMAIL_INVALID: "Enter a valid email address.",
  PASSWORD_TOO_SHORT: "Use at least 8 characters.",
  PASSWORD_TOO_LONG: "Password is too long (72 bytes at most).",
  PASSWORD_REQUIRED: "Enter your password.",
  PHONE_REQUIRED: "Enter your mobile number.",
  PHONE_INVALID: "Enter a valid mobile number (10 to 15 digits).",
  CODE_INVALID: "Enter the 6-digit code from your email.",
} as const;
