/** The addresses this service asks. Its own are in the controllers; the web app reaches /auth/* as /api/auth/* through the gateway. */

/** The user service, which owns accounts. */
export const USER_ROUTES = {
  ACCOUNTS: "/internal/users",
  account: (userId: string) => `/internal/users/${userId}`,
} as const;

/** Header that carries INTERNAL_SERVICE_KEY on calls between EV Spot services. */
export const SERVICE_KEY_HEADER = "x-evspot-service-key";
