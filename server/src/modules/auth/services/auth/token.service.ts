import { createHash, randomBytes } from "node:crypto";
import jwt from "jsonwebtoken";
import { ROLES } from "../../models/user/user.model.js";
import type { ITokenService, TokenConfig, TokenPayload } from "../../interfaces/service/auth/ITokenService.js";

export class TokenService implements ITokenService {
  constructor(private _config: TokenConfig) {}

  generateAccessToken(payload: TokenPayload): string {
    return jwt.sign({ role: payload.role }, this._config.accessSecret, {
      algorithm: "HS256",
      subject: payload.userId,
      expiresIn: `${this._config.accessExpiresInMinutes}m`,
    });
  }

  verifyAccessToken(token: string): TokenPayload | null {
    try {
      // Pin the algorithm so a forged "alg: none" token is never accepted.
      const p = jwt.verify(token, this._config.accessSecret, { algorithms: ["HS256"] });
      if (typeof p === "string" || typeof p.sub !== "string") return null;
      const role = p["role"];
      if (typeof role !== "string" || !(ROLES as readonly string[]).includes(role)) return null;
      return { userId: p.sub, role: role as TokenPayload["role"] };
    } catch {
      return null;
    }
  }

  generateRefreshToken(): string {
    return randomBytes(32).toString("base64url");
  }

  hashRefreshToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
  }
}
