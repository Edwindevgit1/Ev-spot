export const PLAN_MODELS = ["fixed", "commission"] as const;
export type PlanModel = (typeof PLAN_MODELS)[number];

export const SUBSCRIPTION_STATUSES = ["pending", "active", "expired", "ended"] as const;
/** pending: chosen but not paid or accepted. active. expired: a fixed period that ran out. ended: replaced by another plan or abandoned. */
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const RENEWAL_STATUSES = ["not_applicable", "scheduled", "due", "lapsed"] as const;
export type RenewalStatus = (typeof RENEWAL_STATUSES)[number];

/** Bumped whenever the commission terms below change, so an accepted agreement says which text it was. */
export const AGREEMENT_VERSION = "2026-01";
export const MAX_MONTHLY_RUPEES = 1_000_000;
export const RENEW_WINDOW_DAYS = 7;

export const FIXED_TERMS = [
  "You pay the monthly amount shown, up front, for one month at a time.",
  "No commission is taken from the charging payments you receive.",
  "Your plan starts only after the payment is verified.",
  "You can renew during the last 7 days of a month. A lapsed plan has to be started again at the price then in force.",
  "The monthly fee is not refundable. You cannot move to the commission plan before your paid month ends.",
];

export const COMMISSION_TERMS = [
  "There is no monthly fee.",
  "The platform keeps the percentage shown from every charging payment a driver successfully completes.",
  "You receive the remaining amount in your EV Spot wallet.",
  "No commission is taken on failed, cancelled or fully refunded payments. A partial refund reduces the commission in proportion.",
  "The percentage you accept stays fixed for as long as this plan is active, even if the platform changes its price later.",
  "You can move to the fixed monthly plan at any time.",
];
