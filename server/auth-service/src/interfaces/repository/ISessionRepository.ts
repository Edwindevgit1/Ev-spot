import type { ISession } from "../../models/session/session.model.js";

export interface ISessionRepository {
  create(data: Partial<ISession>): Promise<ISession>;
  findByTokenHash(tokenHash: string): Promise<ISession | null>;
  /** Revoke one session. Returns false if it was already revoked or missing. */
  revokeById(sessionId: string): Promise<boolean>;
  revokeByTokenHash(tokenHash: string): Promise<void>;
  /** Revoke every active session of a user (token theft response). */
  revokeAllForUser(userId: string): Promise<void>;
}
