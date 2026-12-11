import { createHash } from "node:crypto";
import { z } from "zod";
import { objectId } from "./bookingParams.js";

/**
 * The walk-in request a driver is asked to approve: this station, with this car, now. Immutable once the proposal exists.
 * Nothing else belongs here: a walk-in has no slot, charger, battery levels, fee or tariff when it is asked for (the owner
 * picks the charger and enters the levels later), and who the driver is comes from the verified session, never from params.
 * The approval carries `paramsHash`, so it can only approve exactly what was shown. The EV Spot server re-checks everything.
 */
export const walkInParamsSchema = z
  .object({
    stationId: objectId,
    /** The driver's selected car, as the verified driver context supplied it. */
    carId: objectId,
  })
  .strict();
export type WalkInParams = z.infer<typeof walkInParamsSchema>;

/** The one representation of a walk-in request: ids lower-cased. The same logical request gives the same canonical form. */
export function canonicalWalkInParams(p: WalkInParams): WalkInParams {
  return { stationId: p.stationId.toLowerCase(), carId: p.carId.toLowerCase() };
}

const KEY_ORDER: (keyof WalkInParams)[] = ["carId", "stationId"];

/** Canonical JSON: keys in the fixed order (carId, stationId), no whitespace. Independent of the order the input's keys came in. */
export function walkInCanonicalJson(p: WalkInParams): string {
  const c = canonicalWalkInParams(p);
  return `{${KEY_ORDER.map((k) => `${JSON.stringify(k)}:${JSON.stringify(c[k])}`).join(",")}}`;
}

/** sha256 of the canonical JSON, hex. */
export const walkInParamsHash = (p: WalkInParams): string => createHash("sha256").update(walkInCanonicalJson(p)).digest("hex");

/** Validates untrusted input and returns the canonical params with their hash. Throws a ZodError when invalid (unknown keys included). */
export function parseWalkInParams(input: unknown): { params: WalkInParams; paramsHash: string } {
  const params = canonicalWalkInParams(walkInParamsSchema.parse(input));
  return { params, paramsHash: walkInParamsHash(params) };
}
