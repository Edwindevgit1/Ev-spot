export const AUTH_MESSAGES = {
  REGISTER_SUCCESS: "Account created.",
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
} as const;
