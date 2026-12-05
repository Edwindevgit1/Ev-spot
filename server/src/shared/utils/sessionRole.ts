import type { Request } from "express";
import { ROLES, type Role } from "../../modules/auth/models/user/user.model.js";
import { SESSION_ROLE_HEADER, sessionCookieNames } from "../constants/cookies.js";

const isRole = (v: unknown): v is Role => typeof v === "string" && (ROLES as readonly string[]).includes(v);

/**
 * Which role's session a request belongs to. The web app names it in a header (the admin area always says "admin").
 * With no header, use the first role that has a cookie, so plain API clients keep working.
 */
export function resolveSessionRole(req: Request): Role {
  const header = req.get(SESSION_ROLE_HEADER);
  if (isRole(header)) return header;
  for (const role of ["user", "owner", "admin"] as const) {
    const { access, refresh } = sessionCookieNames(role);
    if (req.cookies?.[access] || req.cookies?.[refresh]) return role;
  }
  return "user";
}
