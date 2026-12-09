import { z } from "zod";
import { BOOKING_MESSAGES } from "../../../shared/constants/messages.js";

const when = z.iso.datetime({ offset: true, message: BOOKING_MESSAGES.SLOT_NOT_HOUR });

const soc = (max: number) => z.number({ error: BOOKING_MESSAGES.SOC_INVALID }).min(0, BOOKING_MESSAGES.SOC_INVALID).max(max, BOOKING_MESSAGES.SOC_INVALID);
const socQuery = (max: number) => z.coerce.number({ error: BOOKING_MESSAGES.SOC_INVALID }).min(0, BOOKING_MESSAGES.SOC_INVALID).max(max, BOOKING_MESSAGES.SOC_INVALID);

export const createBookingSchema = z.object({
  body: z
    .object({
      stationId: z.string().min(1, BOOKING_MESSAGES.STATION_NOT_FOUND),
      carId: z.string().min(1, BOOKING_MESSAGES.STATION_NOT_FOUND),
      startsAt: when,
      /** Battery level now and the level wanted, in percent. The server works out the energy and cost from them. */
      socCurrent: soc(99),
      socTarget: soc(100),
      /** Which charger of the station. Without it, the fastest one that fits the car. */
      chargerIndex: z
        .number({ error: BOOKING_MESSAGES.CHARGER_INVALID })
        .int(BOOKING_MESSAGES.CHARGER_INVALID)
        .min(0, BOOKING_MESSAGES.CHARGER_INVALID)
        .max(20, BOOKING_MESSAGES.CHARGER_INVALID)
        .optional(),
    })
    .strict()
    .refine((b) => b.socTarget > b.socCurrent, { message: BOOKING_MESSAGES.SOC_INVALID, path: ["socTarget"] }),
});

export const quoteQuerySchema = z.object({
  query: z.object({
    stationId: z.string().min(1, BOOKING_MESSAGES.STATION_NOT_FOUND),
    carId: z.string().min(1, BOOKING_MESSAGES.STATION_NOT_FOUND),
    socCurrent: socQuery(99),
    socTarget: socQuery(100),
    chargerIndex: z.coerce
      .number({ error: BOOKING_MESSAGES.CHARGER_INVALID })
      .int(BOOKING_MESSAGES.CHARGER_INVALID)
      .min(0, BOOKING_MESSAGES.CHARGER_INVALID)
      .max(20, BOOKING_MESSAGES.CHARGER_INVALID)
      .optional(),
  }),
});

export const takenQuerySchema = z.object({
  query: z.object({
    stationId: z.string().min(1, BOOKING_MESSAGES.STATION_NOT_FOUND),
    chargerIndex: z.coerce.number({ error: BOOKING_MESSAGES.CHARGER_INVALID }).int(BOOKING_MESSAGES.CHARGER_INVALID).min(0, BOOKING_MESSAGES.CHARGER_INVALID).max(20, BOOKING_MESSAGES.CHARGER_INVALID),
    from: when,
    to: when,
  }),
});

/** The driver's reason, needed when cancelling within 3 hours of the slot. The service decides when it is needed. */
export const cancelBookingSchema = z.object({
  body: z
    .object({ reason: z.string().trim().max(300, "Keep the reason under 300 characters.").optional() })
    .strict()
    .optional(),
});
