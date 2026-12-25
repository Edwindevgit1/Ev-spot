import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import type { EmailedCode, PendingSignup } from "../../../../domain/pending-signup";
import type { PendingSignupRepository } from "../../pending-signup.repository";
import { PendingSignupSchemaClass } from "../entities/pending-signup.schema";
import { PendingSignupMapper } from "../mappers/pending-signup.mapper";

@Injectable()
export class PendingSignupDocumentRepository implements PendingSignupRepository {
  constructor(@InjectModel(PendingSignupSchemaClass.name) private readonly pendingSignupModel: Model<PendingSignupSchemaClass>) {}

  async findByEmail(email: string): Promise<PendingSignup | null> {
    const pending = await this.pendingSignupModel.findOne({ email });
    return pending ? PendingSignupMapper.toDomain(pending) : null;
  }

  async save(data: PendingSignup): Promise<void> {
    // Full replace, so a field left out this time (e.g. phone) does not survive from an earlier attempt.
    await this.pendingSignupModel.replaceOne({ email: data.email }, data, { upsert: true });
  }

  async setOtp(email: string, otp: EmailedCode): Promise<void> {
    await this.pendingSignupModel.updateOne({ email }, { $set: { otp } });
  }

  async incrementOtpAttempts(email: string): Promise<void> {
    await this.pendingSignupModel.updateOne({ email }, { $inc: { "otp.attempts": 1 } });
  }

  async deleteByEmail(email: string): Promise<void> {
    await this.pendingSignupModel.deleteOne({ email });
  }
}
