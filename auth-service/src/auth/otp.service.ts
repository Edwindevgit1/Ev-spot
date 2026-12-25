import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../config/config.type";

export const OTP_LENGTH = 6;
/** A code stops working this long after it is sent. After that the user must request a new one. */
export const OTP_TTL_MINUTES = 1;
/** Wrong guesses allowed on one code. After this the user must request a new code. */
export const OTP_MAX_ATTEMPTS = 5;
/** Minimum wait between two codes for the same account. */
export const OTP_RESEND_COOLDOWN_SECONDS = 30;

/** Six-digit codes sent by email. */
@Injectable()
export class OtpService {
  /** Keys the hash, so a leaked database alone is not enough to check guesses. */
  private readonly secret: string;

  constructor(configService: ConfigService<AllConfigType>) {
    this.secret = configService.getOrThrow("auth.accessSecret", { infer: true });
  }

  generate(): string {
    // randomInt is uniform, unlike Math.random. Leading zeros are kept, so the code is always 6 characters.
    return randomInt(0, 10 ** OTP_LENGTH)
      .toString()
      .padStart(OTP_LENGTH, "0");
  }

  /** `subject` ties a code to one email and one use, so it is good for nothing else. */
  hash(subject: string, code: string): string {
    return createHmac("sha256", this.secret).update(`${subject}:${code}`).digest("hex");
  }

  matches(subject: string, code: string, storedHash: string): boolean {
    const a = Buffer.from(this.hash(subject, code), "utf8");
    const b = Buffer.from(storedHash, "utf8");
    return a.length === b.length && timingSafeEqual(a, b);
  }
}
