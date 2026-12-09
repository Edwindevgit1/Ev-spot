import { z } from "zod";
import { BOOKING_MESSAGES } from "../../../shared/constants/messages.js";
import { MAX_ISSUE_LENGTH, MAX_REASON_LENGTH, MIN_NOTE_LENGTH } from "../constants/booking.constants.js";
import { ISSUE_KINDS } from "../models/booking.model.js";

/** A rejection always carries a reason. */
export const rejectBookingSchema = z.object({
  body: z
    .object({
      reason: z
        .string({ error: BOOKING_MESSAGES.REASON_REQUIRED })
        .trim()
        .min(MIN_NOTE_LENGTH, BOOKING_MESSAGES.REASON_REQUIRED)
        .max(MAX_REASON_LENGTH, `Keep the reason under ${MAX_REASON_LENGTH} characters.`),
    })
    .strict(),
});

export const reportIssueSchema = z.object({
  body: z
    .object({
      kind: z.enum(ISSUE_KINDS, { error: BOOKING_MESSAGES.ISSUE_KIND_INVALID }),
      note: z
        .string({ error: BOOKING_MESSAGES.ISSUE_NOTE_REQUIRED })
        .trim()
        .min(MIN_NOTE_LENGTH, BOOKING_MESSAGES.ISSUE_NOTE_REQUIRED)
        .max(MAX_ISSUE_LENGTH, `Keep the note under ${MAX_ISSUE_LENGTH} characters.`),
    })
    .strict(),
});

/** The energy used, in kWh. The service also checks it against what the slot allows. */
export const completeBookingSchema = z.object({
  body: z.object({ consumedKwh: z.number({ error: BOOKING_MESSAGES.CONSUMED_INVALID }).min(0, BOOKING_MESSAGES.CONSUMED_INVALID).max(1000, BOOKING_MESSAGES.CONSUMED_INVALID) }).strict(),
});

/** An optional note with the decision on a cancellation request. */
export const cancellationDecisionSchema = z.object({
  body: z
    .object({ note: z.string().trim().max(MAX_REASON_LENGTH, `Keep the note under ${MAX_REASON_LENGTH} characters.`).optional() })
    .strict()
    .optional(),
});
