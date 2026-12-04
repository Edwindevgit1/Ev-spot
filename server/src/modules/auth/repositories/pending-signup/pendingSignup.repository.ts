import type { IPendingSignupRepository } from "../../interfaces/repository/IPendingSignupRepository.js";
import { type IPendingSignupData, type IPendingSignupOtp, PendingSignup } from "../../models/pending-signup/pendingSignup.model.js";

// This file only talks to MongoDB. Business rules live in the service layer.
export class PendingSignupRepository implements IPendingSignupRepository {
  async findByEmail(email: string) {
    return await PendingSignup.findOne({ email });
  }

  async save(data: IPendingSignupData): Promise<void> {
    // Full replace, so a field left out this time (e.g. phone) does not survive from an earlier attempt.
    await PendingSignup.replaceOne({ email: data.email }, data, { upsert: true });
  }

  async setOtp(email: string, otp: IPendingSignupOtp): Promise<void> {
    await PendingSignup.updateOne({ email }, { $set: { otp } });
  }

  async incrementOtpAttempts(email: string): Promise<void> {
    await PendingSignup.updateOne({ email }, { $inc: { "otp.attempts": 1 } });
  }

  async deleteByEmail(email: string): Promise<void> {
    await PendingSignup.deleteOne({ email });
  }
}
