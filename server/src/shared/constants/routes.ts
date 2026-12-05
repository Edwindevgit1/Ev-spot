/** One monolithic server. Every feature mounts its routes here; the client proxies /api/<feature> to them. */
export const ROUTES = {
  BASE: {
    AUTH: "/auth",
    USER: "/user",
    ADMIN: "/admin",
    MAP: "/map",
    STATIONS: "/stations",
    HEALTH: "/health",
  },
  USER: {
    PROFILE: "/profile",
    NOTIFICATIONS: "/notifications",
    NOTIFICATIONS_READ_ALL: "/notifications/read-all",
    NOTIFICATION_READ: "/notifications/:id/read",
  },
  ADMIN: {
    OWNERS: "/owners",
    /** One station owner with their own details and every station they listed. */
    OWNER: "/owners/:id",
    APPROVE_OWNER: "/owners/:id/approve",
    REJECT_OWNER: "/owners/:id/reject",
    BLOCK_OWNER: "/owners/:id/block",
    UNBLOCK_OWNER: "/owners/:id/unblock",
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
  },
  AUTH: {
    REGISTER: "/signup",
    LOGIN: "/login",
    ADMIN_LOGIN: "/admin/login",
    REFRESH_TOKEN: "/refresh",
    LOGOUT: "/logout",
    GET_ME: "/me",
    ADMIN_ME: "/admin/me",
    VERIFY_EMAIL: "/verify-email",
    RESEND_CODE: "/resend-code",
    GOOGLE: "/google",
    GOOGLE_SIGNUP: "/google/signup",
    FORGOT_PASSWORD: "/forgot-password",
    VERIFY_RESET_CODE: "/verify-reset-code",
    RESET_PASSWORD: "/reset-password",
    /** Signed in, no password yet (Google accounts): get a code, then set one. */
    SET_PASSWORD_CODE: "/set-password/code",
    SET_PASSWORD: "/set-password",
    /** Signed in with a password: give the current one and choose a new one. */
    CHANGE_PASSWORD: "/change-password",
  },
} as const;
