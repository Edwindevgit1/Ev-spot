import type { Role } from "../../../models/user/user.model.js";

/** What is stored inside the access token. */
export interface TokenPayload {
  userId: string;
  role: Role;
}

export interface ITokenService {
  generateAccessToken(payload: TokenPayload): string;
  /** Returns null for a missing, expired, tampered or malformed token. */
  verifyAccessToken(token: string): TokenPayload | null;
  /** Opaque random token. Only its hash is stored. */
  generateRefreshToken(): string;
  hashRefreshToken(token: string): string;
}
