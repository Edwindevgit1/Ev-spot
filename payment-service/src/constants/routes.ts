/**
 * Calls this service makes. Its own addresses are the folders in src/app: the web app reaches the paying and money addresses
 * under /owner/subscription and /admin/subscriptions through the gateway (plans under them go to the subscription service), the
 * admin dashboard's /admin/dashboard, and
 * the payment gateway /webhooks/payments; adding money is /payments/topups, and Razorpay's reports /webhooks/topups; /internal/payment is only for the other services.
 */
export const USER_ROUTES = {
  account: (userId: string) => `/internal/users/${encodeURIComponent(userId)}`,
  accounts: (userIds: string[]) => `/internal/users?ids=${userIds.join(",")}`,
  OWNERS: "/internal/users?role=owner",
  overview: (since: Date) => `/internal/users/overview?since=${encodeURIComponent(since.toISOString())}`,
} as const;

export const WALLET_ROUTES = {
  operation: (name: string) => `/internal/wallet/${name}`,
} as const;

export const SUBSCRIPTION_ROUTES = {
  operation: (name: string) => `/internal/subscription/${name}`,
} as const;

export const NOTIFICATION_ROUTES = {
  NOTIFICATIONS: "/internal/notifications",
} as const;

export const STATION_ROUTES = {
  operation: (name: string) => `/internal/station/${name}`,
} as const;

export const BOOKING_ROUTES = {
  operation: (name: string) => `/internal/booking/${name}`,
} as const;

/** Header that carries INTERNAL_SERVICE_KEY on calls between EV Spot services. */
export const SERVICE_KEY_HEADER = "x-evspot-service-key";
