/**
 * Calls this service makes. Its own addresses are the folders in src/app; the web app reaches /stations,
 * /admin/stations and /admin/owners/:id through the gateway.
 */
export const USER_ROUTES = {
  account: (userId: string) => `/internal/users/${userId}`,
  accounts: (userIds: string[]) => `/internal/users?ids=${userIds.join(",")}`,
} as const;

export const SERVER_ROUTES = {
  STATION_SYNC: "/internal/stations/sync",
} as const;

/** Header that carries INTERNAL_SERVICE_KEY on calls between EV Spot services. */
export const SERVICE_KEY_HEADER = "x-evspot-service-key";
