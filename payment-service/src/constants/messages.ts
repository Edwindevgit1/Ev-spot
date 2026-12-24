export const AUTH_MESSAGES = {
  NOT_AUTHENTICATED: "Please log in.",
  ACCOUNT_BLOCKED: "This account has been blocked. Contact support if you think this is a mistake.",
  ACCESS_DENIED: "You do not have access to this.",
  UPSTREAM_UNAVAILABLE: "This is not available right now. Try again in a moment.",
  SERVICE_KEY_INVALID: "This call is only for EV Spot services.",
} as const;

export const TOP_UP_MESSAGES = {
  OPTIONS_FETCHED: "Payment options fetched.",
  STARTED: "Payment started.",
  CREDITED: "Money added to your wallet.",
  ON_ITS_WAY: "Payment received. The money will be in your wallet in a few minutes.",
  ADDED_TITLE: "Money added",
  added: (paise: number) => `₹${(paise / 100).toLocaleString("en-IN")} was added to your wallet.`,
  AMOUNT_INVALID: "Enter a whole amount from ₹10 to ₹10,000.",
  NOT_FOUND: "Payment not found.",
  NOT_CONFIGURED: "Adding money is not available yet.",
  UNAVAILABLE: "The payment could not be started. Try again in a moment.",
  INVALID_SIGNATURE: "This payment could not be verified.",
  NO_WALLET: "Only drivers and station owners have a wallet.",
  WEBHOOK_BAD: "Webhook not accepted.",
} as const;

export const SUBSCRIPTION_MESSAGES = {
  NOT_FOUND: "Subscription not found.",
  NOT_PENDING: "This selection is no longer waiting to be activated. Choose a plan again.",
  PAYMENTS_NOT_CONFIGURED: "Subscription payments are not set up yet.",
  PAYMENT_ORDER_CREATED: "Payment started.",
  PAYMENT_NOT_FOUND: "Payment not found.",
  INVALID_SIGNATURE: "The payment could not be verified.",
  PAYMENT_VERIFIED: "Payment verified. Your subscription is active.",
  PAYMENT_FAILED: "Payment failed. Your plan was not activated. You can try again.",
  PAYMENT_ALREADY_USED: "This payment was already used.",
  TEST_PAYMENTS_OFF: "Test payments are not available.",
  PAYMENT_AWAITING_CONFIRMATION: "Payment received. It takes effect when the payment provider confirms the amount.",
  PAYMENT_UNFINISHED: "This payment was not completed. Please try again.",
  PAYMENT_RETURNED: "This payment could not be used for your plan, so the money was returned to your wallet.",
  PAYMENT_REFUND_DUE: "This payment could not be used for your plan. It is recorded for a refund.",
  GATEWAY_REFUND_NOTE: "Card payment not used for your plan. Money returned to your wallet.",
  NOT_GATEWAY_PAYMENT: "This payment was made from the wallet and cannot be settled through the gateway.",
  PAID_FROM_WALLET: "Paid from your wallet. Your plan is active.",
  REVENUE_FETCHED: "Subscription revenue fetched.",
  WALLET_NOTE_INITIAL: "Subscription: monthly plan",
  WALLET_NOTE_RENEWAL: "Subscription: monthly plan renewal",
  WALLET_REFUND_NOTE: "Subscription payment not completed. Money returned to your wallet.",
  COMMISSIONS_FETCHED: "Commission history fetched.",
  PAYMENTS_FETCHED: "Subscription payments fetched.",
  NOTIFY_ACTIVE_TITLE: "Subscription active",
  WEBHOOK_BAD: "Webhook not accepted.",
} as const;

/** The wallet service's own words for its refusal, kept equal to them: a payment given up for it is recognised by this. */
export const WALLET_MESSAGES = {
  INSUFFICIENT: "Not enough money in your wallet. Add money and try again.",
} as const;

export const ADMIN_MESSAGES = {
  DASHBOARD_FETCHED: "Dashboard fetched.",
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
