import type { NextResponse } from "next/server";
import { sessionCookieNames } from "@/constants/cookies";

/** Writes the session cookies. httpOnly so scripts can't read tokens; SameSite=Lax blocks cross-site POSTs. */
export class AuthCookies {
  private readonly _base;

  constructor(
    secure: boolean,
    private _accessTtlMinutes: number,
    private _refreshTtlDays: number,
  ) {
    this._base = { httpOnly: true, sameSite: "lax", secure, path: "/" } as const;
  }

  /** Sets the cookies for one session key only. Other accounts' sessions in the same browser are left alone. */
  set(res: NextResponse, key: string, accessToken: string, refreshToken: string): void {
    const names = sessionCookieNames(key);
    res.cookies.set(names.access, accessToken, { ...this._base, maxAge: this._accessTtlMinutes * 60 });
    res.cookies.set(names.refresh, refreshToken, { ...this._base, maxAge: this._refreshTtlDays * 86_400 });
  }

  clear(res: NextResponse, key: string): void {
    const names = sessionCookieNames(key);
    for (const name of [names.access, names.refresh]) res.cookies.set(name, "", { ...this._base, maxAge: 0 });
  }
}
