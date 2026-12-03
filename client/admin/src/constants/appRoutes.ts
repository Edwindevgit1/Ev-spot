/** Frontend paths for the admin app (it has its own origin, so no /admin prefix). */
export const APP_ROUTES = {
  PUBLIC: {
    LOGIN: "/login",
  },
  ADMIN: {
    DASHBOARD: "/",
  },
} as const;
