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
  ACCOUNT_BLOCKED: "This account has been blocked. Contact support if you think this is a mistake.",
  INVALID_OTP: "That code is not right. Check the email and try again.",
  OTP_EXPIRED: "That code has expired. Request a new one.",
  OTP_ATTEMPTS_EXCEEDED: "Too many wrong codes. Request a new one.",
  RESEND_COOLDOWN: "Please wait before requesting another code.",
  PASSWORD_RESET_CODE_SENT: "If an account exists for this email, a reset code is on its way.",
  RESET_CODE_VERIFIED: "Code verified. Choose a new password.",
  PASSWORD_RESET_SUCCESS: "Your password has been changed. Log in with your new password.",
  SET_PASSWORD_CODE_SENT: "We emailed you a 6-digit code. Enter it to set your password.",
  PASSWORD_SET: "Password set. You can now log in with your email and password.",
  PASSWORD_CHANGED: "Your password has been updated.",
  CURRENT_PASSWORD_WRONG: "Your current password is not right.",
  NEW_PASSWORD_SAME: "Choose a password different from your current one.",
  NO_PASSWORD_YET: "This account has no password yet. Set one first.",
  RESET_SESSION_INVALID: "Your reset session has expired. Start again.",
  GOOGLE_NOT_CONFIGURED: "Google sign-in is not set up on the server yet.",
  GOOGLE_AUTH_FAILED: "Google sign-in did not work. Try again.",
  GOOGLE_NO_ACCOUNT: "No account uses this Google account yet. Sign up with Google first.",
  GOOGLE_EMAIL_NOT_VERIFIED: "Your Google account email is not verified. Verify it with Google and try again.",
  GOOGLE_OWNER_NEEDS_EMAIL: "Station owners sign up with email, because we need a mobile number for each station.",
} as const;

export const USER_MESSAGES = {
  PROFILE_FETCHED: "Profile fetched.",
  PROFILE_UPDATED: "Profile updated.",
  NOTIFICATIONS_FETCHED: "Notifications fetched.",
  NOTIFICATION_READ: "Marked as read.",
  NOTIFICATIONS_ALL_READ: "All notifications marked as read.",
  NOTIFICATION_NOT_FOUND: "Notification not found.",
  NOTHING_TO_UPDATE: "Change at least one field.",
} as const;

export const STATION_MESSAGES = {
  FETCHED: "Stations fetched.",
  CREATED: "Station added.",
  UPDATED: "Station updated.",
  NOT_FOUND: "Station not found.",
  REVIEWED: "Station review saved.",
  PROVIDER_INVALID: "Choose whether you are a house owner or a station owner.",
  REVIEW_INVALID: "Choose Approved, Rejected or Needs correction.",
  NOTE_REQUIRED: "Add a note explaining what the owner needs to correct.",
  NOTE_INVALID: "The note must be 500 characters or fewer.",
  REVIEW_QUEUE_FILTER_INVALID: "Choose a valid review status to filter by.",
  REVIEW_APPROVED_TITLE: "Station approved",
  REVIEW_APPROVED_BODY: "Your charging station is approved and now visible to drivers.",
  REVIEW_REJECTED_TITLE: "Station rejected",
  REVIEW_REJECTED_BODY: "An admin rejected your charging station. Open My stations to see the reason.",
  REVIEW_CORRECTION_TITLE: "Station needs correction",
  REVIEW_CORRECTION_BODY: "An admin asked for a correction to your charging station. Open My stations to see what to fix.",
  OWNER_ONLY: "Only station owners can list charging stations.",
  OWNER_NOT_APPROVED: "Your owner account must be approved by an admin before you can add stations.",
  NAME_INVALID: "Enter a station name of 2 to 80 characters.",
  ADDRESS_INVALID: "Enter the station address (5 to 200 characters).",
  LOCATION_INVALID: "Pick a valid location on the map.",
  CONNECTOR_INVALID: "Add 1 to 6 connectors, each with a type from the list and a power between 0 and 500 kW.",
  STATUS_INVALID: "Choose a valid status.",
} as const;

/** Sent once to every new account when it is created. */
export const WELCOME_MESSAGES = {
  DRIVER_TITLE: "Welcome to EV Spot",
  DRIVER_BODY: "We're glad you're here. Find chargers near you on the map and book the hours you need.",
  OWNER_TITLE: "Welcome to EV Spot, station owner",
  OWNER_BODY: "Thanks for joining us. An admin will review your account before you can list charging stations. We'll let you know once it's approved.",
} as const;

export const ADMIN_MESSAGES = {
  OWNERS_FETCHED: "Station owners fetched.",
  OWNER_APPROVED: "Station owner approved.",
  OWNER_REJECTED: "Station owner rejected.",
  OWNER_BLOCKED: "Station owner blocked.",
  OWNER_UNBLOCKED: "Station owner unblocked.",
  OWNER_BLOCKED_TITLE: "Your owner account has been blocked",
  OWNER_BLOCKED_BODY: "You can't log in while it is blocked. Contact support if you think this is a mistake.",
  OWNER_UNBLOCKED_TITLE: "Your owner account is active again",
  OWNER_UNBLOCKED_BODY: "You can log in and use EV Spot again.",
  OWNER_NOT_FOUND: "Station owner not found.",
  OWNER_APPROVED_TITLE: "Your owner account is approved",
  OWNER_APPROVED_BODY: "You can now list your charging stations on EV Spot.",
  OWNER_REJECTED_TITLE: "Your owner account was not approved",
  OWNER_REJECTED_BODY: "You can still use EV Spot as a driver. Contact us if you think this is a mistake.",
} as const;

export const MAP_MESSAGES = {
  ROUTE_FOUND: "Route found.",
  NO_ROUTE: "No driving route found between those points.",
  ROUTING_UNAVAILABLE: "Routing is unavailable right now. Try again shortly.",
  COORDS_INVALID: "Use latitude,longitude, for example 9.93,76.26.",
  BBOX_INVALID: "Use west,south,east,north as four coordinates inside the map.",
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
