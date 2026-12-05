import type { CookieOptions, Response } from "express";
import type { Role } from "../../modules/auth/models/user/user.model.js";
import { env } from "../config/env.js";
import { jwtConfig } from "../config/jwt.js";
import { sessionCookieNames } from "../constants/cookies.js";

/** httpOnly so scripts can't read tokens. SameSite=Lax blocks cross-site POSTs. Secure in production. */
const base: CookieOptions = { httpOnly: true, sameSite: "lax", secure: env.isProd, path: "/" };

/** Sets the cookies for one role only. Other roles' sessions in the same browser are left alone. */
export function setAuthCookies(res: Response, role: Role, accessToken: string, refreshToken: string): void {
  const names = sessionCookieNames(role);
  res.cookie(names.access, accessToken, { ...base, maxAge: jwtConfig.accessExpiresInMinutes * 60_000 });
  res.cookie(names.refresh, refreshToken, { ...base, maxAge: jwtConfig.refreshExpiresInDays * 86_400_000 });
}

export function clearAuthCookies(res: Response, role: Role): void {
  const names = sessionCookieNames(role);
  res.clearCookie(names.access, base);
  res.clearCookie(names.refresh, base);
}
