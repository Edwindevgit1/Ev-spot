/** Paths are relative to this service. The API gateway adds the public prefix (e.g. /api). */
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
  },
} as const;
