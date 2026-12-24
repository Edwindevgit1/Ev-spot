export const AUTH_MESSAGES = {
  NOT_AUTHENTICATED: "Please log in.",
  ACCOUNT_BLOCKED: "This account has been blocked. Contact support if you think this is a mistake.",
  ACCESS_DENIED: "You do not have access to this.",
  UPSTREAM_UNAVAILABLE: "This is not available right now. Try again in a moment.",
  SERVICE_KEY_INVALID: "This call is only for EV Spot services.",
} as const;

export const WALLET_MESSAGES = {
  FETCHED: "Wallet fetched.",
  TOPPED_UP: "Money added to your wallet.",
  TOPUP_UNAVAILABLE: "Adding money is not available yet.",
  AMOUNT_INVALID: "Enter a whole amount from ₹10 to ₹10,000.",
  INSUFFICIENT: "Not enough money in your wallet. Add money and try again.",
  TOPUP_NOTE: "Money added",
  TOPUP_KEY_USED: "This payment was already added with another amount.",
  BOOKING_PAID_NOTE: "Booking fee",
  ENERGY_CHARGE_NOTE: "Energy used",
  BOOKING_REFUND_NOTE: "Booking refunded",
  REFUND_CANCELLED_NOTE: "Booking cancelled, fully refunded",
  REFUND_REJECTED_NOTE: "Booking rejected, fully refunded",
  REFUND_UNUSED_NOTE: "Unused energy refunded",
  REFUND_ENERGY_ONLY_NOTE: "Energy refunded, booking fee kept",
  EARNING_NOTE: "Booking earnings",
} as const;

export const ADMIN_MESSAGES = {
  ACTIVITY_FETCHED: "Activity fetched.",
  LEDGER_FETCHED: "Payments fetched.",
  LEDGER_FILTER_INVALID: "Choose a valid payment type, direction and page size.",
  LEDGER_CURSOR_INVALID: "That page of payments is no longer valid. Start again from the first page.",
  USER_NOT_FOUND: "User not found.",
} as const;

export const COMMON_MESSAGES = {
  VALIDATION_FAILED: "Please check the highlighted fields.",
  BAD_JSON: "Request body is not valid JSON.",
  TOO_LARGE: "Request is too large.",
  NOT_FOUND: "Not found.",
  RATE_LIMITED: "Too many attempts. Please wait a few minutes and try again.",
  NOT_IMPORTED: "Wallets are being moved. Try again shortly.",
  INTERNAL: "Something went wrong. Please try again.",
} as const;
