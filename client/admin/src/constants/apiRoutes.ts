/** Backend paths. Admin sign-in and "me" are the admin endpoints, which check the role on the server. */
export const API_ROUTES = {
  AUTH: {
    LOGIN: "/auth/admin/login",
    LOGOUT: "/auth/logout",
    REFRESH: "/auth/refresh",
    ME: "/auth/admin/me",
  },
} as const;
