import { createHash, randomBytes } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import jwt from "jsonwebtoken";
import type { AllConfigType } from "../config/config.type";
import { ROLES } from "../roles/roles.enum";
import type { JwtPayload } from "./types/jwt-payload.type";

/** Issues the access tokens, which the other services verify too, and the refresh tokens, which only this one takes. */
@Injectable()
export class TokenService {
  constructor(private readonly configService: ConfigService<AllConfigType>) {}

  generateAccessToken({ userId, role }: JwtPayload): string {
    const { accessSecret, accessTtlMinutes } = this.configService.getOrThrow("auth", { infer: true });
    return jwt.sign({ role }, accessSecret, { algorithm: "HS256", subject: userId, expiresIn: `${accessTtlMinutes}m` });
  }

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

  /** Opaque random string. Only its hash is stored. */
  generateRefreshToken(): string {
    return randomBytes(32).toString("base64url");
  }

  hashRefreshToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
  }
}
