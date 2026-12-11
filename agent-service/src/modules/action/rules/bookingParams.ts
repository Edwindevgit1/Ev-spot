import { createHash } from "node:crypto";
import { z } from "zod";

/**
 * The booking a driver is asked to approve. Immutable once the proposal exists: approval executes these stored values,
 * never anything sent with the approval, and the driver's approval carries `paramsHash` so it can only approve exactly
 * what was shown. The bounds match the EV Spot server's own validation of POST /bookings (it re-checks everything).
 */
export const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "must be an id");

export const bookingParamsSchema = z
  .object({
    stationId: objectId,
    carId: objectId,
    /** Which charger of the station: the slot list is per charger. */
    chargerIndex: z.number().int().min(0).max(20),
    /** The slot start, exactly as EV Spot listed it. */
    startsAt: z.iso.datetime({ offset: true }),
    /** The date string taken from the slots response; the agent does no time-zone arithmetic of its own. */
    slotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD"),
    /** Battery percent now and wanted. Both come from the driver; nothing is filled in silently. */
    socCurrent: z.number().min(0).max(99),
    socTarget: z.number().min(0).max(100),
  })
  .strict()
  .refine((p) => p.socTarget > p.socCurrent, { message: "socTarget must be above socCurrent", path: ["socTarget"] });

export type BookingParams = z.infer<typeof bookingParamsSchema>;

/**
 * The one representation of a booking request: ids lower-cased, the slot start as a UTC ISO string, keys in a fixed order.
 * Two inputs that mean the same booking give the same canonical form (and hash); any real difference changes it.
 */
export function canonicalParams(p: BookingParams): BookingParams {
  return {
    stationId: p.stationId.toLowerCase(),
    carId: p.carId.toLowerCase(),
    chargerIndex: p.chargerIndex,
    startsAt: new Date(p.startsAt).toISOString(),
    slotDate: p.slotDate,
    socCurrent: p.socCurrent,
    socTarget: p.socTarget,
  };
}

const KEY_ORDER: (keyof BookingParams)[] = ["carId", "chargerIndex", "slotDate", "socCurrent", "socTarget", "startsAt", "stationId"];

/** Canonical JSON: sorted keys, no whitespace. Independent of the order the input's keys came in. */
export function canonicalJson(p: BookingParams): string {
  const c = canonicalParams(p);
  return `{${KEY_ORDER.map((k) => `${JSON.stringify(k)}:${JSON.stringify(c[k])}`).join(",")}}`;
}

/** sha256 of the canonical JSON, hex. */
export const paramsHash = (p: BookingParams): string => createHash("sha256").update(canonicalJson(p)).digest("hex");

/** Validates untrusted input and returns the canonical params with their hash. Throws a ZodError when invalid. */
export function parseBookingParams(input: unknown): { params: BookingParams; paramsHash: string } {
  const params = canonicalParams(bookingParamsSchema.parse(input));
  return { params, paramsHash: paramsHash(params) };
}
