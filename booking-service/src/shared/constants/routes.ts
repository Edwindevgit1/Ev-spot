/**
 * Calls this service makes. Its own addresses are the folders in src/app; the web app and the agent reach /bookings,
 * /walk-ins, /owner/bookings, /owner/walk-ins, the energy write-offs under /admin and /map/stations/availability through
 * the gateway.
 */
export const USER_ROUTES = {
  account: (userId: string) => `/internal/users/${userId}`,
  accounts: (userIds: string[]) => `/internal/users?ids=${userIds.join(",")}`,
} as const;

export const WALLET_ROUTES = {
  /** One wallet operation: see CoreClient. */
  OPERATION: (operation: string) => `/internal/wallet/${operation}`,
} as const;

export const PAYMENT_ROUTES = {
  /** One commission operation: see CoreClient. */
  OPERATION: (operation: string) => `/internal/payment/${operation}`,
} as const;

export const SUBSCRIPTION_ROUTES = {
  /** One owner plan operation: see CoreClient. */
  OPERATION: (operation: string) => `/internal/subscription/${operation}`,
} as const;

export const SERVER_ROUTES = {
  /** One car or station operation, or the list of held fees: see CoreClient. */
  CORE: (operation: string) => `/internal/core/${operation}`,
  /** The server's read-only copy of bookings and walk-ins. */
  SESSION_SYNC: "/internal/sessions/sync",
} as const;

export const NOTIFICATION_ROUTES = { NOTIFICATIONS: "/internal/notifications" } as const;

/** Header that carries INTERNAL_SERVICE_KEY on calls between EV Spot services. */
export const SERVICE_KEY_HEADER = "x-evspot-service-key";
/** Header the agent service (agent-service/) sends on every call it makes for a driver. */
export const AGENT_KEY_HEADER = "x-evspot-agent-key";
