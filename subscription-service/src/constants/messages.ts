export const AUTH_MESSAGES = {
  NOT_AUTHENTICATED: "Please log in.",
  ACCOUNT_BLOCKED: "This account has been blocked. Contact support if you think this is a mistake.",
  ACCESS_DENIED: "You do not have access to this.",
  UPSTREAM_UNAVAILABLE: "This is not available right now. Try again in a moment.",
  SERVICE_KEY_INVALID: "This call is only for EV Spot services.",
} as const;

export const SUBSCRIPTION_MESSAGES = {
  PLANS_FETCHED: "Subscription plans fetched.",
  PLAN_UPDATED: "Plan saved.",
  PLAN_ENABLED: "Plan enabled. Owners can now choose it.",
  PLAN_DISABLED: "Plan disabled. No new owners can choose it.",
  PLAN_NEEDS_PRICE: "Set a price for this plan before enabling it.",
  PLAN_UNAVAILABLE: "This plan is not available right now.",
  AMOUNT_INVALID: "Monthly amount must be more than ₹0 and at most ₹10,00,000, with up to 2 decimals.",
  PERCENT_INVALID: "Commission must be more than 0% and at most 100%, with up to 2 decimals.",
  FIELD_MISMATCH: "That field does not belong to this plan.",
  NOTHING_TO_UPDATE: "Send a price or an enabled flag.",
  OWNER_NOT_ELIGIBLE: "Only approved station owners can choose a plan.",
  SELECTED: "Plan selected. Complete the next step to activate it.",
  ALREADY_ACTIVE: "You are already on this plan.",
  SWITCH_BLOCKED: "Your monthly plan is paid up. Cancel it first to choose the commission plan. It ends at once and the rest of the month is not refunded.",
  NOT_FOUND: "Subscription not found.",
  NOT_PENDING: "This selection is no longer waiting to be activated. Choose a plan again.",
  PRICE_CHANGED: "The price of this plan changed after you chose it. Choose the plan again to see the new price.",
  WRONG_MODEL: "This action does not apply to this plan.",
  AGREEMENT_REQUIRED: "Accept the commission terms to continue.",
  COMMISSION_ACTIVATED: "Commission plan activated.",
  RENEW_NOT_ACTIVE: "You have no active fixed plan to renew.",
  RENEW_TOO_EARLY: "You can renew during the last 7 days of your paid month.",
  RENEW_CANCELLED: "This plan is cancelled, so it will not renew. You can choose a plan once it ends.",
  CANCELLED: "Plan cancelled.",
  NOTHING_TO_CANCEL: "You have no plan or selection to cancel.",
  ALREADY_CANCELLED: "This plan is already cancelled. It runs until its paid month ends.",
  CANCELLED_WAIT: "Your plan is cancelled. It runs until its paid month ends, and you can choose it again after that.",
  NOTIFY_CANCELLED_TITLE: "Subscription cancelled",
  NOTIFY_CANCELLED_BODY_COMMISSION: "Your commission plan has been cancelled. Your stations are hidden from drivers until you choose a plan.",
  NOTIFY_CANCELLED_BODY_FIXED: "Your monthly plan has been cancelled and ended at once. The rest of the paid month is not refunded. You can choose a plan again.",
  CURRENT_FETCHED: "Subscription fetched.",
  HISTORY_FETCHED: "Subscription history fetched.",
  OWNERS_FETCHED: "Owner subscriptions fetched.",
  SUMMARY_FETCHED: "Subscription summary fetched.",
  NOTIFY_ACTIVE_TITLE: "Subscription active",
} as const;

export const ADMIN_MESSAGES = {
  OWNER_NOT_FOUND: "Station owner not found.",
} as const;

export const COMMON_MESSAGES = {
  VALIDATION_FAILED: "Please check the highlighted fields.",
  BAD_JSON: "Request body is not valid JSON.",
  TOO_LARGE: "Request is too large.",
  NOT_FOUND: "Not found.",
  RATE_LIMITED: "Too many attempts. Please wait a few minutes and try again.",
  NOT_IMPORTED: "Plans are being moved. Try again shortly.",
  INTERNAL: "Something went wrong. Please try again.",
} as const;
