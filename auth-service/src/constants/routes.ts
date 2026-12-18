/**
 * The addresses this service answers. Next.js takes them from the folders in src/app (one route.ts each); they are listed
 * here for reference and for calls to the user service. The web app reaches /auth/* as /api/auth/* through the gateway.
 * /internal/* is for the other services only and is not exposed by the gateway.
 */
/** The user service, which owns accounts. */
export const USER_ROUTES = {
  ACCOUNTS: "/internal/users",
  account: (userId: string) => `/internal/users/${userId}`,
} as const;

/** Header that carries INTERNAL_SERVICE_KEY on calls between EV Spot services. */
export const SERVICE_KEY_HEADER = "x-evspot-service-key";
