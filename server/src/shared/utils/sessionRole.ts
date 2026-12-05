import type { Request } from "express";
import { ROLES, type Role } from "../../modules/auth/models/user/user.model.js";
import { SESSION_ROLE_HEADER, sessionCookieNames } from "../constants/cookies.js";

const isRole = (v: unknown): v is Role => typeof v === "string" && (ROLES as readonly string[]).includes(v);

/**
 * Which role's session a request belongs to. The web app names it in a header (the admin area always says "admin").
 * With no header, use the first driver or owner session that has a cookie, so plain API clients keep working.
 * Admin is never guessed: a tab that has not signed in yet sends no header, and must not be taken for an admin
 * just because an admin is signed in elsewhere in the same browser. The admin area always names "admin".
 */
export function resolveSessionRole(req: Request): Role {
  const header = req.get(SESSION_ROLE_HEADER);
  if (isRole(header)) return header;
  for (const role of ["user", "owner"] as const) {
    const { access, refresh } = sessionCookieNames(role);
    if (req.cookies?.[access] || req.cookies?.[refresh]) return role;
  }
  return "user";
}
