/** Header that carries INTERNAL_SERVICE_KEY on calls between EV Spot services. */
export const SERVICE_KEY_HEADER = "x-evspot-service-key";

/**
 * Every feature mounts its routes here; the client proxies /api/<feature> to them. /auth/* is not here: signing in is a
 * service of its own (auth-service/).
 */
export const ROUTES = {
  BASE: {
    /** Calls from the other EV Spot services, with the internal service key. The gateway does not expose it. */
    INTERNAL: "/internal",
    ADMIN: "/admin",
    MAP: "/map",
    HEALTH: "/health",
    CARS: "/cars",
    FAVORITES: "/favorites",
  },
  INTERNAL: {
    ACCOUNT_SYNC: "/accounts/sync",
    /** From the station service. */
    STATION_SYNC: "/stations/sync",
    /** From the booking service: a car or station operation, and its copies of bookings and walk-ins. */
    CORE: "/core/:operation",
    SESSION_SYNC: "/sessions/sync",
  },
  ADMIN: {
    /** Plans, owners' subscriptions and the money they bring in are the payment service's (payment-service/). */
    /** Every payment on the platform, newest first, with filters and cursor paging. Read only. */
    PAYMENTS_LEDGER: "/payments/ledger",
    /** The admin dashboard: every figure, series and recent list in one read. Read only. */
    DASHBOARD: "/dashboard",
    /** Account lists, blocks, approvals and admin rights are the user service's (user-service/). */
    /** One driver's registered cars, bookings and wallet transactions, for the admin user page. */
    USER_CARS: "/users/:id/cars",
    USER_BOOKINGS: "/users/:id/bookings",
    USER_TRANSACTIONS: "/users/:id/transactions",
  },
  MAP: {
    /** GET ?from=lat,lng&to=lat,lng: fastest driving route. */
    ROUTE: "/route",
    /** Approved charging stations inside ?bbox=west,south,east,north */
    STATIONS: "/stations",
  },
} as const;
