import { z } from "zod";
import { WALKIN_MESSAGES } from "../../../shared/constants/messages.js";

/** What a driver sends when they ask for a charger here. */
export const requestWalkInSchema = z.object({
  body: z
    .object({
      stationId: z.string().min(1, WALKIN_MESSAGES.STATION_NOT_FOUND),
      carId: z.string().min(1, WALKIN_MESSAGES.STATION_NOT_FOUND),
      /** Optional idempotency key (the agent service sends one). The same format as a booking's. */
      clientRequestId: z
        .string({ error: WALKIN_MESSAGES.REQUEST_ID_INVALID })
        .regex(/^[A-Za-z0-9-]{16,64}$/, WALKIN_MESSAGES.REQUEST_ID_INVALID)
        .optional(),
    })
    .strict(),
});

/** The owner picks the charger that is free, by its place in the station's list. */
export const acceptWalkInSchema = z.object({
  body: z
    .object({
      chargerIndex: z.number({ error: WALKIN_MESSAGES.CHARGER_INVALID }).int(WALKIN_MESSAGES.CHARGER_INVALID).min(0, WALKIN_MESSAGES.CHARGER_INVALID).max(20, WALKIN_MESSAGES.CHARGER_INVALID),
    })
    .strict(),
});

export const declineWalkInSchema = z.object({
  body: z
    .object({
      reason: z.string({ error: WALKIN_MESSAGES.REASON_REQUIRED }).trim().min(3, WALKIN_MESSAGES.REASON_REQUIRED).max(300, WALKIN_MESSAGES.REASON_REQUIRED),
    })
    .strict(),
});

/** The battery levels when charging starts, in percent. */
export const startWalkInSchema = z.object({
  body: z
    .object({
      socCurrent: z.number({ error: WALKIN_MESSAGES.SOC_INVALID }).min(0, WALKIN_MESSAGES.SOC_INVALID).max(99, WALKIN_MESSAGES.SOC_INVALID),
      socTarget: z.number({ error: WALKIN_MESSAGES.SOC_INVALID }).min(1, WALKIN_MESSAGES.SOC_INVALID).max(100, WALKIN_MESSAGES.SOC_INVALID),
    })
    .strict()
    .refine((b) => b.socTarget > b.socCurrent, { message: WALKIN_MESSAGES.SOC_INVALID, path: ["socTarget"] }),
});

/** The energy the charger delivered, in kWh. */
export const finishWalkInSchema = z.object({
  body: z
    .object({
      consumedKwh: z.number({ error: WALKIN_MESSAGES.CONSUMED_INVALID }).gt(0, WALKIN_MESSAGES.CONSUMED_INVALID).max(1000, WALKIN_MESSAGES.CONSUMED_INVALID),
    })
    .strict(),
});
