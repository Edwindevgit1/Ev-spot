import type { Role } from "../../modules/auth/models/user/user.model.js";

/**
 * Each role keeps its own pair of session cookies (ev_user_*, ev_owner_*, ev_admin_*).
 * Cookies are shared by every tab of a browser, so one pair for everyone meant an admin logging in or out
 * replaced or cleared a driver's or owner's session. With separate pairs, each role signs in and out on its own.
 */
export const sessionCookieNames = (role: Role) => ({ access: `ev_${role}_access`, refresh: `ev_${role}_refresh` });

/** Header the web app sends to say which role's session this tab is using. */
export const SESSION_ROLE_HEADER = "x-session-role";
