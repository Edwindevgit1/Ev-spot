import { PasswordReset } from "../../../../domain/password-reset";
import type { PasswordResetSchemaClass } from "../entities/password-reset.schema";

export class PasswordResetMapper {
  static toDomain(raw: PasswordResetSchemaClass): PasswordReset {
    const reset = new PasswordReset();
    reset.email = raw.email;
    reset.codeHash = raw.codeHash;
    reset.otpExpiresAt = raw.otpExpiresAt;
    reset.attempts = raw.attempts;
    reset.sentAt = raw.sentAt;
    reset.resetTokenHash = raw.resetTokenHash;
    reset.resetTokenExpiresAt = raw.resetTokenExpiresAt;
    reset.expiresAt = raw.expiresAt;
    return reset;
  }
}
