import jwt from "jsonwebtoken";
import { ROLES } from "../../models/user/user.model.js";
import type { ITokenService, TokenPayload } from "../../interfaces/service/auth/ITokenService.js";

export class TokenService implements ITokenService {
  /** @param _accessSecret JWT_ACCESS_SECRET, the same value as in the auth service. */
  constructor(private _accessSecret: string) {}

  verifyAccessToken(token: string): TokenPayload | null {
    try {
      // Pin the algorithm so a forged "alg: none" token is never accepted.
      const p = jwt.verify(token, this._accessSecret, { algorithms: ["HS256"] });
      if (typeof p === "string" || typeof p.sub !== "string") return null;
      const role = p["role"];
      if (typeof role !== "string" || !(ROLES as readonly string[]).includes(role)) return null;
      return { userId: p.sub, role: role as TokenPayload["role"] };
    } catch {
      return null;
    }
  }
}
