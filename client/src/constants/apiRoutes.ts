/** Backend paths. Pages and services never contain literal URLs. Base URL is set in services/api.ts. */
export const API_ROUTES = {
  ADMIN: {
    OWNERS: "/admin/owners",
    approveOwner: (id: string) => `/admin/owners/${id}/approve`,
  },
  USER: {
    PROFILE: "/user/profile",
    NOTIFICATIONS: "/user/notifications",
    NOTIFICATIONS_READ_ALL: "/user/notifications/read-all",
    notificationRead: (id: string) => `/user/notifications/${id}/read`,
  },
  MAP: {
    ROUTE: "/map/route",
    /** Charging stations inside a bounding box: ?bbox=west,south,east,north */
    STATIONS: "/map/stations",
  },
  AUTH: {
    REGISTER: "/auth/signup",
    VERIFY_EMAIL: "/auth/verify-email",
    RESEND_CODE: "/auth/resend-code",
    LOGIN: "/auth/login",
    /** Sign in or sign up with a Google account. Sends the Google access token. */
    GOOGLE: "/auth/google",
    /** Password reset: request a code, verify it for a one-time token, then set the new password. */
    FORGOT_PASSWORD: "/auth/forgot-password",
    VERIFY_RESET_CODE: "/auth/verify-reset-code",
    RESET_PASSWORD: "/auth/reset-password",
    /** Signed in without a password (Google): email a code, then save a first password. */
    SET_PASSWORD_CODE: "/auth/set-password/code",
    SET_PASSWORD: "/auth/set-password",
    CHANGE_PASSWORD: "/auth/change-password",
    /** Google sign-up. Like email sign-up, it waits for the emailed code. */
    GOOGLE_SIGNUP: "/auth/google/signup",
    /** Only an account with the admin role gets a session here. */
    ADMIN_LOGIN: "/auth/admin/login",
    LOGOUT: "/auth/logout",
    REFRESH: "/auth/refresh",
    ME: "/auth/me",
  },
} as const;
