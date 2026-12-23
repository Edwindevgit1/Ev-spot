/**
 * Calls this service makes. Its own addresses are the folders in src/app: the web app reaches /owner/subscription and
 * /admin/subscriptions through the gateway (plan payments under them go to the payment service); /internal/subscription is
 * only for the other services.
 */
export const USER_ROUTES = {
  account: (userId: string) => `/internal/users/${encodeURIComponent(userId)}`,
  accounts: (userIds: string[]) => `/internal/users?ids=${userIds.join(",")}`,
  OWNERS: "/internal/users?role=owner",
} as const;

export const PAYMENT_ROUTES = {
  operation: (name: string) => `/internal/payment/${name}`,
} as const;

export const NOTIFICATION_ROUTES = {
  NOTIFICATIONS: "/internal/notifications",
} as const;

export const SERVER_ROUTES = {
  /** How many plan and subscription records the server still holds from before this service existed. */
  LEGACY_PLANS: "/internal/core/subscription.legacyCount",
} as const;

/** Header that carries INTERNAL_SERVICE_KEY on calls between EV Spot services. */
export const SERVICE_KEY_HEADER = "x-evspot-service-key";
