/**
 * The addresses this service answers. Next.js takes them from the folders in src/app (one route.ts each); they are listed
 * here for reference and for calls to the server. The web app reaches /auth/* as /api/auth/* through the gateway.
 * /internal/* is for the server only and is not exposed by the gateway.
 */
export const SERVER_ROUTES = {
  ACCOUNT_CREATED: "/internal/accounts/created",
} as const;

/** Header that carries INTERNAL_SERVICE_KEY on calls between the server and this service. */
export const SERVICE_KEY_HEADER = "x-evspot-service-key";
