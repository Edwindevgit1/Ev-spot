/**
 * Calls this service makes to the other services. Its own addresses are the folders in src/app; the web app reaches
 * /user/profile, /cars and /admin/{users,owners,admins}/... through the gateway. /internal/* is for the other services only.
 */
export const AUTH_ROUTES = {
  REVOKE_SESSIONS: "/internal/sessions/revoke",
  credentials: (userId: string) => `/internal/credentials/${userId}`,
} as const;

export const NOTIFICATION_ROUTES = {
  NOTIFICATIONS: "/internal/notifications",
} as const;

/** Header that carries INTERNAL_SERVICE_KEY on calls between EV Spot services. */
export const SERVICE_KEY_HEADER = "x-evspot-service-key";
