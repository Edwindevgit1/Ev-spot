/** Backend paths. Pages and services never contain literal URLs. Base URL is set in services/api.ts. */
export const API_ROUTES = {
  AUTH: {
    REGISTER: "/auth/signup",
    VERIFY_EMAIL: "/auth/verify-email",
    RESEND_CODE: "/auth/resend-code",
    LOGIN: "/auth/login",
    /** Sign in or sign up with a Google account. Sends the Google access token. */
    GOOGLE: "/auth/google",
    /** Google sign-up. Like email sign-up, it waits for the emailed code. */
    GOOGLE_SIGNUP: "/auth/google/signup",
    /** Only an account with the admin role gets a session here. */
    ADMIN_LOGIN: "/auth/admin/login",
    LOGOUT: "/auth/logout",
    REFRESH: "/auth/refresh",
    ME: "/auth/me",
  },
} as const;
