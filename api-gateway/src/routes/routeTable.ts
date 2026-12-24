import type { Role } from "../constants/session.ts";
import type { ServiceName } from "../constants/services.ts";

/**
 * Who may pass:
 *   public   anyone. The service decides: signing in, chargers (their own key) and the payment provider (its signature).
 *   session  anyone with a valid access token.
 *   a role   a valid access token of that role.
 * The service checks the same again, against the account as it is right now: this is the first door, not the only one.
 */
export type Access = "public" | "session" | Role;

export interface Route {
  service: ServiceName;
  /**
   * The address after /api. ":name" is one segment, "(a|b)" a choice, and "/*" at the end also covers everything below it.
   */
  path: string;
  access: Access;
  /** Which allowance its requests use. */
  limit?: "sign-in" | "charger";
  /** Taken off before the request is passed on. Only the agent service's own paths lack it. */
  stripPrefix?: string;
}

/**
 * Every address the web app, a charger or the payment provider may call, and the service that answers it. The first match
 * wins. Several services share /admin, /owner and /cars, so those are listed one by one. Anything else is a 404: a new
 * endpoint has to be added here. /internal is for calls between the services and must never be.
 */
export const ROUTES: readonly Route[] = [
  // Signing in, sessions and passwords.
  { service: "auth", path: "/auth/(me|change-password|set-password)", access: "session" },
  { service: "auth", path: "/auth/set-password/code", access: "session" },
  { service: "auth", path: "/auth/admin/me", access: "admin" },
  { service: "auth", path: "/auth/(refresh|logout)", access: "public" },
  { service: "auth", path: "/auth/*", access: "public", limit: "sign-in" },

  // Accounts and drivers' cars.
  { service: "user", path: "/user/profile", access: "session" },
  { service: "user", path: "/cars", access: "user" },
  { service: "user", path: "/cars/:id", access: "user" },
  { service: "user", path: "/admin/(users|owners)", access: "admin" },
  { service: "user", path: "/admin/users/:id", access: "admin" },
  { service: "user", path: "/admin/users/:id/cars", access: "admin" },
  { service: "user", path: "/admin/(users|admins|owners)/:id/(block|unblock|make-admin|remove|approve|reject)", access: "admin" },

  // Notifications and their live stream.
  { service: "notification", path: "/user/notifications/*", access: "session" },

  // Stations, the map, directions and favorites.
  { service: "station", path: "/stations/*", access: "session" },
  { service: "station", path: "/favorites/*", access: "user" },
  { service: "station", path: "/map/(stations|route)", access: "session" },
  { service: "station", path: "/cars/:id/nearby-stations", access: "user" },
  { service: "station", path: "/admin/stations/*", access: "admin" },
  { service: "station", path: "/admin/owners/:id", access: "admin" },

  // Bookings, walk-ins and charger availability.
  { service: "booking", path: "/(bookings|walk-ins)/*", access: "user" },
  { service: "booking", path: "/map/stations/availability", access: "user" },
  { service: "booking", path: "/owner/(bookings|walk-ins)/*", access: "owner" },
  { service: "booking", path: "/admin/(bookings|walk-ins)/:id/write-off", access: "admin" },
  { service: "booking", path: "/admin/payments/attention", access: "admin" },
  { service: "booking", path: "/admin/users/:id/bookings", access: "admin" },

  // What chargers report, and live progress.
  { service: "charging", path: "/charger/*", access: "public", limit: "charger" },
  { service: "charging", path: "/charging/*", access: "session" },
  { service: "charging", path: "/owner/charging/*", access: "owner" },

  // Wallets.
  { service: "wallet", path: "/wallet/*", access: "user" },
  { service: "wallet", path: "/owner/wallet/*", access: "owner" },
  { service: "wallet", path: "/admin/payments/ledger", access: "admin" },
  { service: "wallet", path: "/admin/users/:id/transactions", access: "admin" },

  // Owners' plans.
  { service: "subscription", path: "/owner/subscription/(plans|current|history|select|cancel|commission/accept)", access: "owner" },
  { service: "subscription", path: "/admin/subscriptions/(plans|owners|summary)/*", access: "admin" },
  { service: "subscription", path: "/admin/owners/:id/subscription", access: "admin" },

  // Paying for plans, commissions, the admin's dashboard, and the payment provider's reports.
  { service: "payment", path: "/owner/subscription/(fixed|payments|commissions)/*", access: "owner" },
  { service: "payment", path: "/admin/subscriptions/(payments|revenue|commissions)", access: "admin" },
  { service: "payment", path: "/admin/dashboard", access: "admin" },
  { service: "payment", path: "/webhooks/*", access: "public" },
  // Adding money to a wallet, a driver's or an owner's, through the payment provider.
  { service: "payment", path: "/payments/topups/*", access: "session" },

  // Messages between drivers and station owners, and their live stream.
  { service: "chat", path: "/chat/*", access: "session" },

  // The charging assistant. It tells owners and admins itself that it is for drivers.
  { service: "agent", path: "/agent/(health|ready)", access: "public", stripPrefix: "/agent" },
  { service: "agent", path: "/agent/*", access: "session", stripPrefix: "/agent" },
];

const compile = (path: string): RegExp => {
  const below = path.endsWith("/*");
  const pattern = (below ? path.slice(0, -2) : path).replaceAll("(", "(?:").replace(/:\w+/g, (name, at: number, whole: string) => (whole[at - 1] === "?" ? name : "[^/]+"));
  return new RegExp(`^${pattern}${below ? "(?:/.*)?" : ""}$`);
};

const compiled = ROUTES.map((route) => ({ route, pattern: compile(route.path) }));

/** The route for an address after /api (no query), or null. */
export const matchRoute = (path: string): Route | null => compiled.find(({ pattern }) => pattern.test(path))?.route ?? null;

/** The address the service itself uses for it. */
export const upstreamPath = (route: Route, path: string): string => (route.stripPrefix ? path.slice(route.stripPrefix.length) || "/" : path);
