import { PendingSignup } from "../../../../domain/pending-signup";
import type { PendingSignupSchemaClass } from "../entities/pending-signup.schema";

export class PendingSignupMapper {
  static toDomain(raw: PendingSignupSchemaClass): PendingSignup {
    const pending = new PendingSignup();
    pending.name = raw.name;
    pending.email = raw.email;
    pending.phone = raw.phone;
    pending.passwordHash = raw.passwordHash;
    pending.googleId = raw.googleId;
    pending.role = raw.role;
    pending.otp = { codeHash: raw.otp.codeHash, expiresAt: raw.otp.expiresAt, attempts: raw.otp.attempts, sentAt: raw.otp.sentAt };
    pending.expiresAt = raw.expiresAt;
    return pending;
  }
}
