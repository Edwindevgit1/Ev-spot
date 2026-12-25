import type { Session } from "../../domain/session";

export type NewSession = Pick<Session, "userId" | "tokenHash" | "expiresAt" | "userAgent">;

export abstract class SessionRepository {
  abstract create(data: NewSession): Promise<void>;

  abstract findByTokenHash(tokenHash: string): Promise<Session | null>;

  /** Revoke one session. Returns false if it was already revoked or missing. */
  abstract revokeById(sessionId: string): Promise<boolean>;

  abstract revokeByTokenHash(tokenHash: string): Promise<void>;

  /** Revoke every active session of a user (token theft response). */
  abstract revokeAllForUser(userId: string): Promise<void>;
}
