/** One monolithic server. Every feature mounts its routes here; the client proxies /api/<feature> to them. */
export const ROUTES = {
  BASE: {
    AUTH: "/auth",
    HEALTH: "/health",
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
