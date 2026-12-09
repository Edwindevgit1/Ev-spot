import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import type { IOtpService } from "../../interfaces/service/auth/IOtpService.js";

export const OTP_LENGTH = 6;
/** A code stops working this long after it is sent. After that the user must request a new one. */
export const OTP_TTL_MINUTES = 1;
/** Wrong guesses allowed on one code. After this the user must request a new code. */
export const OTP_MAX_ATTEMPTS = 5;
/** Minimum wait between two codes for the same account. */
export const OTP_RESEND_COOLDOWN_SECONDS = 30;

export class OtpService implements IOtpService {
  /** @param _secret Keys the hash, so a leaked database alone is not enough to check guesses. */
  constructor(private _secret: string) {}

  generate(): string {
    // randomInt is uniform, unlike Math.random. Leading zeros are kept, so the code is always 6 characters.
    return randomInt(0, 10 ** OTP_LENGTH)
      .toString()
      .padStart(OTP_LENGTH, "0");
  }

  hash(subject: string, code: string): string {
    return createHmac("sha256", this._secret).update(`${subject}:${code}`).digest("hex");
  }

  matches(subject: string, code: string, storedHash: string): boolean {
    const a = Buffer.from(this.hash(subject, code), "utf8");
    const b = Buffer.from(storedHash, "utf8");
    return a.length === b.length && timingSafeEqual(a, b);
  }
}
