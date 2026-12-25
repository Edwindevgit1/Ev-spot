import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import type { PasswordReset } from "../../../../domain/password-reset";
import type { PasswordResetRepository } from "../../password-reset.repository";
import { PasswordResetSchemaClass } from "../entities/password-reset.schema";
import { PasswordResetMapper } from "../mappers/password-reset.mapper";

@Injectable()
export class PasswordResetDocumentRepository implements PasswordResetRepository {
  constructor(@InjectModel(PasswordResetSchemaClass.name) private readonly passwordResetModel: Model<PasswordResetSchemaClass>) {}

  async findByEmail(email: string): Promise<PasswordReset | null> {
    const reset = await this.passwordResetModel.findOne({ email });
    return reset ? PasswordResetMapper.toDomain(reset) : null;
  }

  async save(data: PasswordReset): Promise<void> {
    // Full replace, so a token from an earlier attempt does not survive a new code.
    await this.passwordResetModel.replaceOne({ email: data.email }, data, { upsert: true });
  }

  async incrementAttempts(email: string): Promise<void> {
    await this.passwordResetModel.updateOne({ email }, { $inc: { attempts: 1 } });
  }

  async setResetToken(email: string, tokenHash: string, expiresAt: Date): Promise<void> {
    await this.passwordResetModel.updateOne({ email }, { $set: { resetTokenHash: tokenHash, resetTokenExpiresAt: expiresAt } });
  }

  async deleteByEmail(email: string): Promise<void> {
    await this.passwordResetModel.deleteOne({ email });
  }
}
