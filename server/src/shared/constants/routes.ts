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
    USER: "/user",
    ADMIN: "/admin",
    MAP: "/map",
    STATIONS: "/stations",
    HEALTH: "/health",
    CARS: "/cars",
    FAVORITES: "/favorites",
    /** Drivers: charging at a station without a booking. */
    WALK_INS: "/walk-ins",
    WALLET: "/wallet",
    BOOKINGS: "/bookings",
    OWNER_BOOKINGS: "/owner/bookings",
    /** Station owners: walk-ins at their stations. */
    OWNER_WALK_INS: "/owner/walk-ins",
    OWNER_WALLET: "/owner/wallet",
    OWNER_SUBSCRIPTION: "/owner/subscription",
    /** Server-to-server calls from the payment gateway. No session; every call is signature-checked. */
    WEBHOOKS: "/webhooks",
  },
  INTERNAL: {
    ACCOUNT_SYNC: "/accounts/sync",
  },
  USER: {
    NOTIFICATIONS: "/notifications",
    NOTIFICATIONS_READ_ALL: "/notifications/read-all",
    NOTIFICATION_READ: "/notifications/:id/read",
  },
  OWNER_SUBSCRIPTION: {
    PLANS: "/plans",
    CURRENT: "/current",
    HISTORY: "/history",
    COMMISSIONS: "/commissions",
    SELECT: "/select",
    COMMISSION_ACCEPT: "/commission/accept",
    FIXED_PAY: "/fixed/pay",
    CANCEL: "/cancel",
    PAY_FROM_WALLET: "/fixed/pay/wallet",
    RENEW_FROM_WALLET: "/fixed/renew/wallet",
    RENEW: "/fixed/renew",
    PAYMENT_VERIFY: "/payments/:id/verify",
    PAYMENT_TEST: "/payments/:id/test",
  },
  WEBHOOKS: {
    PAYMENTS: "/payments",
  },
  ADMIN: {
    /** Subscription plans, owners' subscriptions and the money they bring in. */
    SUBSCRIPTION_PLANS: "/subscriptions/plans",
    SUBSCRIPTION_PLAN: "/subscriptions/plans/:model",
    SUBSCRIPTION_PLAN_ENABLED: "/subscriptions/plans/:model/enabled",
    SUBSCRIPTION_OWNERS: "/subscriptions/owners",
    SUBSCRIPTION_SUMMARY: "/subscriptions/summary",
    SUBSCRIPTION_REVENUE: "/subscriptions/revenue",
    SUBSCRIPTION_PAYMENTS: "/subscriptions/payments",
    SUBSCRIPTION_COMMISSIONS: "/subscriptions/commissions",
    /** Phase 7e: closes an unpaid energy payment without charging the driver. */
    BOOKING_WRITE_OFF: "/bookings/:id/write-off",
    WALK_IN_WRITE_OFF: "/walk-ins/:id/write-off",
    /** Phase 7d: the sessions still waiting for their energy payment, for an admin to review. Read only. */
    PAYMENTS_ATTENTION: "/payments/attention",
    /** Every payment on the platform, newest first, with filters and cursor paging. Read only. */
    PAYMENTS_LEDGER: "/payments/ledger",
    /** The admin dashboard: every figure, series and recent list in one read. Read only. */
    DASHBOARD: "/dashboard",
    /** Account lists, blocks, approvals and admin rights are the user service's (user-service/). */
    /** One driver's registered cars, bookings and wallet transactions, for the admin user page. */
    USER_CARS: "/users/:id/cars",
    USER_BOOKINGS: "/users/:id/bookings",
    USER_TRANSACTIONS: "/users/:id/transactions",
    /** One station owner with their own details and every station they listed. */
    OWNER: "/owners/:id",
    /** One owner's plan and whether they can operate now, for the station review page. */
    OWNER_SUBSCRIPTION: "/owners/:id/subscription",
    /** Station profiles awaiting or past review. ?status= filters them. */
    STATIONS: "/stations",
    REVIEW_STATION: "/stations/:id/review",
    BLOCK_STATION: "/stations/:id/block",
    UNBLOCK_STATION: "/stations/:id/unblock",
    /** One station for the review detail page. */
    STATION: "/stations/:id",
  },
  MAP: {
    /** GET ?from=lat,lng&to=lat,lng: fastest driving route. */
    ROUTE: "/route",
    /** Approved charging stations inside ?bbox=west,south,east,north */
    STATIONS: "/stations",
    /** Drivers: ?ids=<id>,<id>&carId=<id>. Each charger's recorded occupancy and the owner-reported station status. */
    STATION_AVAILABILITY: "/stations/availability",
  },
} as const;
