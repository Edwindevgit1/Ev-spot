import { z } from "zod";
import { STUCK_PAYMENT_MESSAGES } from "../../shared/constants/messages.js";

/** The owner's correction: the energy actually delivered, and why. The battery-size cap needs the session, so the service checks it. */
export const correctEnergySchema = z.object({
  body: z
    .object({
      consumedKwh: z.number({ error: STUCK_PAYMENT_MESSAGES.KWH_INVALID }).gt(0, STUCK_PAYMENT_MESSAGES.KWH_INVALID).max(1000, STUCK_PAYMENT_MESSAGES.KWH_INVALID),
      reason: z
        .string({ error: STUCK_PAYMENT_MESSAGES.REASON_SHORT_CORRECTION })
        .trim()
        .min(3, STUCK_PAYMENT_MESSAGES.REASON_SHORT_CORRECTION)
        .max(300, STUCK_PAYMENT_MESSAGES.REASON_SHORT_CORRECTION),
    })
    .strict(),
});

/** The owner's preview of a correction: the energy to price. Nothing is written. */
export const previewCorrectionSchema = z.object({
  query: z.object({ consumedKwh: z.coerce.number({ error: STUCK_PAYMENT_MESSAGES.KWH_INVALID }).gt(0, STUCK_PAYMENT_MESSAGES.KWH_INVALID).max(1000, STUCK_PAYMENT_MESSAGES.KWH_INVALID) }).strict(),
});

/** An admin's write-off needs a reason of at least 10 characters. */
export const writeOffSchema = z.object({
  body: z
    .object({
      reason: z.string({ error: STUCK_PAYMENT_MESSAGES.REASON_SHORT_WRITE_OFF }).trim().min(10, STUCK_PAYMENT_MESSAGES.REASON_SHORT_WRITE_OFF).max(300, STUCK_PAYMENT_MESSAGES.REASON_SHORT_WRITE_OFF),
    })
    .strict(),
});

/** The driver's payment. The body is optional; `expectedAmountPaise` is the amount the driver was shown and confirmed. */
export const payEnergySchema = z.object({
  body: z
    .object({
      expectedAmountPaise: z.number({ error: STUCK_PAYMENT_MESSAGES.AMOUNT_CHANGED }).int(STUCK_PAYMENT_MESSAGES.AMOUNT_CHANGED).positive(STUCK_PAYMENT_MESSAGES.AMOUNT_CHANGED).optional(),
    })
    .strict()
    .optional(),
});
