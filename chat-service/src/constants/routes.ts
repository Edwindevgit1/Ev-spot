/** Calls this service makes. Its own addresses are the folders in src/app. */
export const USER_ROUTES = {
  account: (userId: string) => `/internal/users/${userId}`,
} as const;

export const BOOKING_ROUTES = {
  chatSession: (kind: string, id: string) => `/internal/chat/session?kind=${kind}&id=${id}`,
} as const;

export const NOTIFICATION_ROUTES = {
  NOTIFICATIONS: "/internal/notifications",
} as const;

/** Header that carries INTERNAL_SERVICE_KEY on calls between EV Spot services. */
export const SERVICE_KEY_HEADER = "x-evspot-service-key";
