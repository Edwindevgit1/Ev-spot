import type { ISessionRepository } from "../../interfaces/repository/ISessionRepository.js";
import { type ISession, Session } from "../../models/session/session.model.js";
import { BaseRepository } from "../base.repository.js";

export class SessionRepository extends BaseRepository<ISession> implements ISessionRepository {
  constructor() {
    super(Session);
  }

  async findByTokenHash(tokenHash: string): Promise<ISession | null> {
    return await Session.findOne({ tokenHash });
  }

  async revokeById(sessionId: string): Promise<boolean> {
    // Only flips an active session, so two racing refreshes cannot both win.
    const r = await Session.updateOne({ _id: sessionId, revokedAt: { $exists: false } }, { revokedAt: new Date() });
    return r.modifiedCount === 1;
  }

  async revokeByTokenHash(tokenHash: string): Promise<void> {
    await Session.updateOne({ tokenHash, revokedAt: { $exists: false } }, { revokedAt: new Date() });
  }

  async revokeAllForUser(userId: string): Promise<void> {
    await Session.updateMany({ userId, revokedAt: { $exists: false } }, { revokedAt: new Date() });
  }
}
