import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import type { Session } from "../../../../domain/session";
import type { NewSession, SessionRepository } from "../../session.repository";
import { SessionSchemaClass } from "../entities/session.schema";
import { SessionMapper } from "../mappers/session.mapper";

@Injectable()
export class SessionDocumentRepository implements SessionRepository {
  constructor(@InjectModel(SessionSchemaClass.name) private readonly sessionModel: Model<SessionSchemaClass>) {}

  async create(data: NewSession): Promise<void> {
    await this.sessionModel.create(data);
  }

  async findByTokenHash(tokenHash: string): Promise<Session | null> {
    const session = await this.sessionModel.findOne({ tokenHash });
    return session ? SessionMapper.toDomain(session) : null;
  }

  async revokeById(sessionId: string): Promise<boolean> {
    // Only flips an active session, so two racing refreshes cannot both win.
    const r = await this.sessionModel.updateOne({ _id: sessionId, revokedAt: { $exists: false } }, { revokedAt: new Date() });
    return r.modifiedCount === 1;
  }

  async revokeByTokenHash(tokenHash: string): Promise<void> {
    await this.sessionModel.updateOne({ tokenHash, revokedAt: { $exists: false } }, { revokedAt: new Date() });
  }

  async revokeAllForUser(userId: string): Promise<void> {
    await this.sessionModel.updateMany({ userId, revokedAt: { $exists: false } }, { revokedAt: new Date() });
  }
}
