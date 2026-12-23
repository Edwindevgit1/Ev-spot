/**
 * Calls this service makes. Its own addresses are the folders in src/app: the web app and the agent reach /wallet, /owner/wallet and
 * the admin's payment pages through the gateway; /internal/wallet is only for the other services.
 */
export const USER_ROUTES = {
  account: (userId: string) => `/internal/users/${userId}`,
  accounts: (userIds: string[]) => `/internal/users?ids=${userIds.join(",")}`,
} as const;

/** Header that carries INTERNAL_SERVICE_KEY on calls between EV Spot services. */
export const SERVICE_KEY_HEADER = "x-evspot-service-key";
