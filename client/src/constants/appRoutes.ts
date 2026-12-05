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
  },
  /** Admin area. Same app, its own sign-in page and layout. */
  ADMIN: {
    LOGIN: "/admin/login",
    DASHBOARD: "/admin",
    OWNERS: "/admin/station-owners",
    STATIONS: "/admin/stations",
    /** One station's review details. Replace :id with the station id. */
    STATION_DETAIL: "/admin/stations/:id",
  },
} as const;
