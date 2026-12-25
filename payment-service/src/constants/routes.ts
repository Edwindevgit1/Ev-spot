/** Calls this service makes. Its own addresses are in its controllers. */
export const USER_ROUTES = {
  account: (userId: string) => `/internal/users/${encodeURIComponent(userId)}`,
  accounts: (userIds: string[]) => `/internal/users?ids=${userIds.join(",")}`,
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
