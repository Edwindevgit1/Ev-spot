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
      /** Optional idempotency key (a UUID, say). The same key with the same request returns the original booking. */
      clientRequestId: z
        .string({ error: BOOKING_MESSAGES.REQUEST_ID_INVALID })
        .regex(/^[A-Za-z0-9-]{16,64}$/, BOOKING_MESSAGES.REQUEST_ID_INVALID)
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

/** One day's free slots at a station, for a car. The service checks the date is a real one within the booking window. */
export const slotsQuerySchema = z.object({
  query: z.object({
    stationId: z.string().min(1, BOOKING_MESSAGES.STATION_NOT_FOUND),
    carId: z.string().min(1, BOOKING_MESSAGES.STATION_NOT_FOUND),
    /** YYYY-MM-DD (India time), or "today" / "tomorrow", which the server resolves on its own India-time clock. */
    date: z.string({ error: BOOKING_MESSAGES.SLOTS_DATE_INVALID }).regex(/^(\d{4}-\d{2}-\d{2}|today|tomorrow)$/, BOOKING_MESSAGES.SLOTS_DATE_INVALID),
    chargerIndex: z.coerce
      .number({ error: BOOKING_MESSAGES.CHARGER_INVALID })
      .int(BOOKING_MESSAGES.CHARGER_INVALID)
      .min(0, BOOKING_MESSAGES.CHARGER_INVALID)
      .max(20, BOOKING_MESSAGES.CHARGER_INVALID)
      .optional(),
  }),
});

/** POST /bookings/requests/:clientRequestId/close: the same key format POST /bookings accepts. */
export const closeRequestSchema = z.object({
  params: z.object({ clientRequestId: z.string().regex(/^[A-Za-z0-9-]{16,64}$/, BOOKING_MESSAGES.REQUEST_ID_INVALID) }),
});
