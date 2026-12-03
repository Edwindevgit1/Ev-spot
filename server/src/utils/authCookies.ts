import type { CookieOptions, Response } from "express";
import { env } from "../config/env.js";
import { jwtConfig } from "../config/jwt.js";
import { ACCESS_COOKIE, REFRESH_COOKIE } from "../constants/cookies.js";

/** httpOnly so scripts can't read tokens. SameSite=Lax blocks cross-site POSTs. Secure in production. */
const base: CookieOptions = { httpOnly: true, sameSite: "lax", secure: env.isProd, path: "/" };

export function setAuthCookies(res: Response, accessToken: string, refreshToken: string): void {
  res.cookie(ACCESS_COOKIE, accessToken, { ...base, maxAge: jwtConfig.accessExpiresInMinutes * 60_000 });
  res.cookie(REFRESH_COOKIE, refreshToken, { ...base, maxAge: jwtConfig.refreshExpiresInDays * 86_400_000 });
}

export function clearAuthCookies(res: Response): void {
  res.clearCookie(ACCESS_COOKIE, base);
  res.clearCookie(REFRESH_COOKIE, base);
}
