/** The addresses this service asks. Its own are in the controllers; the web app reaches them through the gateway, all but /internal/*. */

/** The user service, which owns accounts and drivers' cars. */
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
