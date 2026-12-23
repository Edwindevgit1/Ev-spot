/**
 * Calls this service makes. Its own addresses are the folders in src/app; the web app reaches /stations,
 * /admin/stations, /admin/owners/:id, /map/stations, /map/route, /favorites and /cars/:id/nearby-stations through the
 * gateway. /internal/* is for the other services only.
 */
export const USER_ROUTES = {
  account: (userId: string) => `/internal/users/${userId}`,
  accounts: (userIds: string[]) => `/internal/users?ids=${userIds.join(",")}`,
  OWNERS: "/internal/users?role=owner",
  car: (userId: string, carId: string) => `/internal/users/${userId}/cars/${encodeURIComponent(carId)}`,
} as const;

export const SUBSCRIPTION_ROUTES = {
  operation: (name: string) => `/internal/subscription/${name}`,
} as const;

export const NOTIFICATION_ROUTES = {
  NOTIFICATIONS: "/internal/notifications",
} as const;

/** Header that carries INTERNAL_SERVICE_KEY on calls between EV Spot services. */
export const SERVICE_KEY_HEADER = "x-evspot-service-key";

/** Header the agent service (agent-service/) sends on every call it makes for a driver. */
export const AGENT_KEY_HEADER = "x-evspot-agent-key";
