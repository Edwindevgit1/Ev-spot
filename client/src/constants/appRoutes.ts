/** Frontend paths. Use these for <Link>, navigate() and the route table. */
export const APP_ROUTES = {
  PUBLIC: {
    HOME: "/",
    LOGIN: "/login",
    SIGNUP: "/signup",
    VERIFY_EMAIL: "/verify-email",
    FORGOT_PASSWORD: "/forgot-password",
    RESET_PASSWORD: "/reset-password",
  },
  USER: {
    PROFILE: "/profile",
    NOTIFICATIONS: "/notifications",
    /** Messages between a driver and a station owner about a booking or walk-in. */
    MESSAGES: "/messages",
    /** One conversation. Replace :id with the conversation id. */
    MESSAGE_THREAD: "/messages/:id",
    /** The profile opened on the My cars section. */
    CARS: "/profile/cars",
    /** A driver's saved charging stations. */
    FAVORITES: "/favorites",
    WALLET: "/profile/wallet",
    BOOKINGS: "/profile/bookings",
    /** Station owners: bookings at their stations, and one booking's details. Replace :id with the booking id. */
    /** Station owners: walk-ins at their stations (charging without a booking). */
    OWNER_WALK_INS: "/owner/walk-ins",
    /** One walk-in at a station. Replace :id with the walk-in id. */
    OWNER_WALK_IN_DETAIL: "/owner/walk-ins/:id",
    OWNER_BOOKINGS: "/owner/bookings",
    /** A station owner's profile. Under /owner, so a reopened tab knows to use the owner's session. */
    OWNER_PROFILE: "/owner/profile",
    OWNER_BOOKING_DETAIL: "/owner/bookings/:id",
    /** A station owner's wallet. */
    OWNER_WALLET: "/owner/wallet",
    /** A station owner's subscription plans, current plan, payments and commission deductions. */
    OWNER_SUBSCRIPTION: "/owner/subscription",
  },
  /** Admin area. Same app, its own sign-in page and layout. */
  ADMIN: {
    LOGIN: "/admin/login",
    DASHBOARD: "/admin",
    OWNERS: "/admin/station-owners",
    /** One station owner: their details and their stations. Replace :id with the owner id. */
    OWNER_DETAIL: "/admin/station-owners/:id",
    STATIONS: "/admin/stations",
    /** One station's review details. Replace :id with the station id. */
    STATION_DETAIL: "/admin/stations/:id",
    SUBSCRIPTIONS: "/admin/subscriptions",
    PAYMENTS: "/admin/payments",
    USERS: "/admin/users",
    /** One account. Replace :id with the user id. */
    USER_DETAIL: "/admin/users/:id",
  },
} as const;
