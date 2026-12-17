import type { Role } from "../../../models/user/user.model.js";

/** What is stored inside the access token. */
export interface TokenPayload {
  userId: string;
  role: Role;
}

/** Checks the access tokens that the auth service (auth-service/) issues. This server never issues one. */
export interface ITokenService {
  /** Returns null for a missing, expired, tampered or malformed token. */
  verifyAccessToken(token: string): TokenPayload | null;
}
