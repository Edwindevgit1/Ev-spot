import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { CookieOptions, Response } from "express";
import type { AllConfigType } from "../config/config.type";
import { sessionCookieNames } from "./session-cookies";

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/** Writes the session cookies. httpOnly so scripts can't read tokens; SameSite=Lax blocks cross-site POSTs. */
@Injectable()
export class AuthCookiesService {
  private readonly base: CookieOptions;
  private readonly accessTtlMs: number;
  private readonly refreshTtlMs: number;

  constructor(configService: ConfigService<AllConfigType>) {
    const { accessTtlMinutes, refreshTtlDays } = configService.getOrThrow("auth", { infer: true });
    this.base = { httpOnly: true, sameSite: "lax", secure: configService.getOrThrow("app.environment", { infer: true }) === "production", path: "/" };
    this.accessTtlMs = accessTtlMinutes * MINUTE_MS;
    this.refreshTtlMs = refreshTtlDays * DAY_MS;
  }

  /** Sets the cookies for one session key only. Other accounts' sessions in the same browser are left alone. */
  set(response: Response, key: string, accessToken: string, refreshToken: string): void {
    const names = sessionCookieNames(key);
    response.cookie(names.access, accessToken, { ...this.base, maxAge: this.accessTtlMs });
    response.cookie(names.refresh, refreshToken, { ...this.base, maxAge: this.refreshTtlMs });
  }

  clear(response: Response, key: string): void {
    const names = sessionCookieNames(key);
    for (const name of [names.access, names.refresh]) response.cookie(name, "", { ...this.base, maxAge: 0 });
  }
}
