import type { Role } from "../../modules/auth/models/user/user.model.js";

/**
 * Each signed-in account keeps its own pair of session cookies, named after its key: the admin's key is "admin",
 * a driver's or owner's key is their account id (ev_<id>_access). Cookies are shared by every tab of a browser,
 * so with one pair per role two drivers would overwrite each other. With one pair per account, each tab can use a
 * different account and nothing gets replaced.
 */
export const ADMIN_SESSION_KEY = "admin";
export const sessionCookieNames = (key: string) => ({ access: `ev_${key}_access`, refresh: `ev_${key}_refresh` });

/** Matches a driver or owner account id (a Mongo ObjectId as hex). */
export const ACCOUNT_KEY = /^[a-f0-9]{24}$/;

/** Header the web app sends to say which session this tab uses: "admin", or the account id. */
export const SESSION_ROLE_HEADER = "x-session-role";
