import { Session } from "../../../../domain/session";
import type { SessionSchemaClass } from "../entities/session.schema";

export class SessionMapper {
  static toDomain(raw: SessionSchemaClass): Session {
    const session = new Session();
    session.id = raw._id.toString();
    session.userId = raw.userId.toString();
    session.tokenHash = raw.tokenHash;
    session.expiresAt = raw.expiresAt;
    session.revokedAt = raw.revokedAt;
    session.userAgent = raw.userAgent;
    session.createdAt = raw.createdAt;
    return session;
  }
}
