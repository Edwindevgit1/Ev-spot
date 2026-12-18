import type { Role } from "@/models/user/user.model";

/** What is stored inside the access token. */
export interface TokenPayload {
  userId: string;
  role: Role;
}

export interface ITokenService {
  /** Returns null for a missing, expired, tampered or malformed token. */
  verifyAccessToken(token: string): TokenPayload | null;
}
