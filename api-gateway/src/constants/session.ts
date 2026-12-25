/*
 * EV Spot's session cookies, as the auth service sets them (auth-service/src/auth/session-cookies.ts). Every signed-in account
 * has its own pair, named after its key: "admin", or a driver's or owner's account id.
 */
export const ADMIN_SESSION_KEY = "admin";
export const ACCOUNT_KEY = /^[a-f0-9]{24}$/;
export const SESSION_COOKIE = /^ev_([a-f0-9]{24})_(?:access|refresh)$/;
export const accessCookieName = (key: string) => `ev_${key}_access`;

/** Names the session a tab uses: "admin", or the account id. A live stream, which cannot set headers, uses ?session=. */
export const SESSION_ROLE_HEADER = "x-session-role";

export const ROLES = ["user", "owner", "admin"] as const;
export type Role = (typeof ROLES)[number];
