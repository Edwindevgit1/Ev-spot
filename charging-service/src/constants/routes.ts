/**
 * Calls this service makes. Its own addresses are the folders in src/app; chargers reach /charger and the web app reaches
 * /charging and /owner/charging through the gateway.
 */
export const USER_ROUTES = {
  account: (userId: string) => `/internal/users/${userId}`,
  accounts: (userIds: string[]) => `/internal/users?ids=${userIds.join(",")}`,
} as const;

export const BOOKING_ROUTES = {
  SESSION: (stationId: string, chargerIndex: number) => `/internal/charging/session?stationId=${stationId}&chargerIndex=${chargerIndex}`,
  ENERGY: "/internal/charging/energy",
} as const;

/** Header that carries INTERNAL_SERVICE_KEY on calls between EV Spot services. */
export const SERVICE_KEY_HEADER = "x-evspot-service-key";
/** Header a charger sends with every report: the key it was given when it was registered. */
export const CHARGER_KEY_HEADER = "x-evspot-charger-key";
