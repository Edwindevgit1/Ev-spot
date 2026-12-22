export const AUTH_MESSAGES = {
  NOT_AUTHENTICATED: "Please log in.",
  ACCESS_DENIED: "You do not have access to this.",
  ACCOUNT_BLOCKED: "This account has been blocked. Contact support if you think this is a mistake.",
  SERVICE_KEY_INVALID: "This request could not be verified.",
} as const;

export const USER_MESSAGES = {
  PROFILE_FETCHED: "Profile fetched.",
  PROFILE_UPDATED: "Profile updated.",
  NOTHING_TO_UPDATE: "Change at least one field.",
  NOT_FOUND: "User not found.",
  ACCOUNT_FETCHED: "Account fetched.",
  ACCOUNTS_FETCHED: "Accounts fetched.",
  LOOKUP_IDS: "Send 1 to 100 account ids.",
  ACCOUNT_CREATED: "Account created.",
  UPSTREAM_UNAVAILABLE: "This is not available right now. Try again in a moment.",
} as const;

export const ADMIN_MESSAGES = {
  OWNERS_FETCHED: "Station owners fetched.",
  USERS_FETCHED: "Users fetched.",
  USER_FETCHED: "User fetched.",
  OWNER_APPROVED: "Station owner approved.",
  OWNER_REJECTED: "Station owner rejected.",
  OWNER_BLOCKED: "Station owner blocked.",
  OWNER_UNBLOCKED: "Station owner unblocked.",
  OWNER_NOT_FOUND: "Station owner not found.",
  USER_NOT_FOUND: "User not found.",
  USER_BLOCKED: "User blocked.",
  USER_UNBLOCKED: "User unblocked.",
  USER_IS_ADMIN: "Admin accounts are managed by a super admin.",
  USER_SELF_BLOCK: "You can't block your own account.",
  NOT_AN_ADMIN: "This account is not an admin.",
  MAKE_ADMIN_DRIVERS_ONLY: "Only drivers can be made admins.",
  MAKE_ADMIN_NOT_READY: "This account needs a verified email and a password before it can sign in to the admin area.",
  SUPER_ADMIN_SELF: "You can't change your own admin access here.",
  SUPER_ADMIN_PROTECTED: "A super admin can't be removed or blocked from here.",
  ADMIN_MADE: "Admin access granted.",
  ADMIN_REMOVED: "Admin access removed.",
  ADMIN_BLOCKED: "Admin blocked.",
  ADMIN_UNBLOCKED: "Admin unblocked.",
} as const;

export const COMMON_MESSAGES = {
  VALIDATION_FAILED: "Please check the highlighted fields.",
  BAD_JSON: "Request body is not valid JSON.",
  TOO_LARGE: "Request is too large.",
  NOT_FOUND: "Not found.",
  RATE_LIMITED: "Too many attempts. Please wait a few minutes and try again.",
  INTERNAL: "Something went wrong. Please try again.",
} as const;

export const FIELD_MESSAGES = {
  NAME_REQUIRED: "Enter your name.",
  NAME_TOO_LONG: "Name is too long.",
  EMAIL_INVALID: "Enter a valid email address.",
  PHONE_REQUIRED: "Enter your mobile number.",
  PHONE_INVALID: "Enter a valid mobile number (10 to 15 digits).",
} as const;
