import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import jwt from "jsonwebtoken";
import type { AllConfigType } from "../config/config.type";
import { ROLES } from "../roles/roles.enum";
import type { JwtPayload } from "./types/jwt-payload.type";

/** Checks the access tokens that the auth service issues. This service never issues one. */
@Injectable()
export class TokenService {
  constructor(private readonly configService: ConfigService<AllConfigType>) {}

  /** Returns null for a missing, expired, tampered or malformed token. */
  verifyAccessToken(token: string): JwtPayload | null {
    try {
      // Pin the algorithm so a forged "alg: none" token is never accepted.
      const p = jwt.verify(token, this.configService.getOrThrow("auth.accessSecret", { infer: true }), { algorithms: ["HS256"] });
      if (typeof p === "string" || typeof p.sub !== "string") return null;
      const role = p["role"];
      if (typeof role !== "string" || !(ROLES as readonly string[]).includes(role)) return null;
      return { userId: p.sub, role: role as JwtPayload["role"] };
    } catch {
      return null;
    }
  }
}
