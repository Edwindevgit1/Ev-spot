import type { IPasswordResetRepository } from "../../interfaces/repository/IPasswordResetRepository.js";
import { type IPasswordResetData, PasswordReset } from "../../models/password-reset/passwordReset.model.js";

// This file only talks to MongoDB. Business rules live in the service layer.
export class PasswordResetRepository implements IPasswordResetRepository {
  async findByEmail(email: string) {
    return await PasswordReset.findOne({ email });
  }

  async save(data: IPasswordResetData): Promise<void> {
    // Full replace, so a token from an earlier attempt does not survive a new code.
    await PasswordReset.replaceOne({ email: data.email }, data, { upsert: true });
  }

  async incrementAttempts(email: string): Promise<void> {
    await PasswordReset.updateOne({ email }, { $inc: { attempts: 1 } });
  }

  async setResetToken(email: string, tokenHash: string, expiresAt: Date): Promise<void> {
    await PasswordReset.updateOne({ email }, { $set: { resetTokenHash: tokenHash, resetTokenExpiresAt: expiresAt } });
  }

  async deleteByEmail(email: string): Promise<void> {
    await PasswordReset.deleteOne({ email });
  }
}
