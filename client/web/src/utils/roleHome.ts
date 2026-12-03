import { APP_ROUTES } from "../constants/appRoutes";
import type { AuthUser } from "../types/auth.types";

/** Where each role lands after signing in. Owners see their profile (review status) until the owner portal exists. */
export const getHomeRoute = (user: AuthUser): string => (user.role === "owner" ? APP_ROUTES.USER.PROFILE : APP_ROUTES.PUBLIC.HOME);
