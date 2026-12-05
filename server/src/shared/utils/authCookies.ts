import type { CookieOptions, Response } from "express";
import { env } from "../config/env.js";
import { jwtConfig } from "../config/jwt.js";
import { sessionCookieNames } from "../constants/cookies.js";

/** httpOnly so scripts can't read tokens. SameSite=Lax blocks cross-site POSTs. Secure in production. */
const base: CookieOptions = { httpOnly: true, sameSite: "lax", secure: env.isProd, path: "/" };

/** Sets the cookies for one session key only. Other accounts' sessions in the same browser are left alone. */
export function setAuthCookies(res: Response, key: string, accessToken: string, refreshToken: string): void {
  const names = sessionCookieNames(key);
  res.cookie(names.access, accessToken, { ...base, maxAge: jwtConfig.accessExpiresInMinutes * 60_000 });
  res.cookie(names.refresh, refreshToken, { ...base, maxAge: jwtConfig.refreshExpiresInDays * 86_400_000 });
}

export function clearAuthCookies(res: Response, key: string): void {
  const names = sessionCookieNames(key);
  res.clearCookie(names.access, base);
  res.clearCookie(names.refresh, base);
}
