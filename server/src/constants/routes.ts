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
  },
} as const;
