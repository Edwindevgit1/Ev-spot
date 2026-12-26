import { APP_ROUTES } from "../constants/appRoutes";
import type { AuthUser } from "../types/auth.types";

/** Where each role lands after signing in. Owners see their profile (review status) until the owner portal exists. */
export const getHomeRoute = (user: AuthUser): string => {
  if (user.role === "admin") return APP_ROUTES.ADMIN.DASHBOARD;
  if (user.role === "owner") return APP_ROUTES.USER.OWNER_PROFILE;
  return APP_ROUTES.PUBLIC.HOME;
};
