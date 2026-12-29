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
  ACTIVITY_FETCHED: "Activity fetched.",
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

/** What people are told about changes to their own account. */
export const NOTICE_MESSAGES = {
  ADMIN_GRANTED_TITLE: "You are now an admin",
  ADMIN_GRANTED_BODY: "You can sign in to the admin area with your email and password.",
  ADMIN_REMOVED_TITLE: "Your admin access was removed",
  ADMIN_REMOVED_BODY: "You can still use EV Spot as a driver. Contact a super admin if you think this is a mistake.",
  ADMIN_BLOCKED_TITLE: "Your admin account has been blocked",
  ADMIN_BLOCKED_BODY: "You can't log in while it is blocked. Contact a super admin if you think this is a mistake.",
  ADMIN_UNBLOCKED_TITLE: "Your admin account is active again",
  ADMIN_UNBLOCKED_BODY: "You can sign in to the admin area again.",
  OWNER_BLOCKED_TITLE: "Your owner account has been blocked",
  OWNER_BLOCKED_BODY: "You can't log in while it is blocked. Contact support if you think this is a mistake.",
  OWNER_UNBLOCKED_TITLE: "Your owner account is active again",
  OWNER_UNBLOCKED_BODY: "You can log in and use EV Spot again.",
  OWNER_APPROVED_TITLE: "Your owner account is approved",
  OWNER_APPROVED_BODY: "Take a subscription plan to start listing your charging stations on EV Spot.",
  OWNER_REJECTED_TITLE: "Your owner account was not approved",
  OWNER_REJECTED_BODY: "You can still use EV Spot as a driver. Contact us if you think this is a mistake.",
  USER_BLOCKED_TITLE: "Your account has been blocked",
  USER_BLOCKED_BODY: "You can't log in while it is blocked. Contact support if you think this is a mistake.",
  USER_UNBLOCKED_TITLE: "Your account is active again",
  USER_UNBLOCKED_BODY: "You can log in and use EV Spot again.",
} as const;

export const WELCOME_MESSAGES = {
  DRIVER_TITLE: "Welcome to EV Spot",
  DRIVER_BODY: "We're glad you're here. Find chargers near you on the map and book the hours you need.",
  OWNER_TITLE: "Welcome to EV Spot, station owner",
  OWNER_BODY: "Thanks for joining us. An admin will review your account before you can list charging stations. We'll let you know once it's approved.",
} as const;

export const CAR_MESSAGES = {
  FETCHED: "Cars fetched.",
  ADDED: "Car added.",
  UPDATED: "Car updated.",
  DELETED: "Car removed.",
  NOT_FOUND: "Car not found.",
  LIMIT_REACHED: "You can save up to 10 cars.",
  NICKNAME_REQUIRED: "Give your car a name.",
  NICKNAME_TOO_LONG: "Name is too long.",
  REGISTRATION_INVALID: "Enter the registration number, for example KL-07-AB-1234.",
  BATTERY_INVALID: "Enter the battery capacity in kWh (1 to 300).",
  CONNECTOR_REQUIRED: "Choose the charging connector your car uses.",
} as const;
