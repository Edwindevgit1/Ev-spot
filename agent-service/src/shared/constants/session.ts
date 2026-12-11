/*
 * The EV Spot server's session conventions, mirrored from server/src/shared/constants/cookies.ts.
 * Each signed-in driver or owner has their own pair of httpOnly cookies named after their account id
 * (ev_<accountId>_access / ev_<accountId>_refresh). The web app names the account a tab uses in X-Session-Role.
 */

/** Header the web app sends to say which session the tab uses: "admin", or the account id. */
export const SESSION_ROLE_HEADER = "x-session-role";
export const ADMIN_SESSION_KEY = "admin";
/** A driver or owner account id: a MongoDB ObjectId in hex. */
export const ACCOUNT_KEY = /^[a-f0-9]{24}$/;
export const accessCookieName = (key: string): string => `ev_${key}_access`;
/** Matches a driver or owner access cookie and captures the account id. Refresh cookies never match. */
export const ACCESS_COOKIE = /^ev_([a-f0-9]{24})_access$/;
/**
 * A compact JWT (header.payload.signature, base64url). Checked before the value is put in a Cookie header, so a
 * crafted value (with ";", "=" or spaces) cannot smuggle extra cookies into the call to the EV Spot server.
 */
export const JWT_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
export const MAX_TOKEN_LENGTH = 4096;
/** The role the EV Spot server gives drivers. */
export const DRIVER_ROLE = "user";
