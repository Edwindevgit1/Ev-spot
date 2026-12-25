/** Calls this service makes. Its own addresses are in its controllers. */
export const USER_ROUTES = {
  account: (userId: string) => `/internal/users/${userId}`,
} as const;

/** Header that carries INTERNAL_SERVICE_KEY on calls between EV Spot services. */
export const SERVICE_KEY_HEADER = "x-evspot-service-key";
