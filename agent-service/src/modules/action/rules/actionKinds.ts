import { z } from "zod";
import type { ActionKind } from "./actionState.js";
import { type BookingParams, objectId, paramsHash as bookingParamsHash, parseBookingParams } from "./bookingParams.js";
import { parseWalkInParams, type WalkInParams, walkInParamsHash } from "./walkInParams.js";

/*
 * What differs between action kinds, and nothing else: the shape of `params` and of `result`. States, transitions, the claim,
 * expiry, rejection and the live-action slot are the same for every kind (actionState.ts and the repository). Pure: no I/O.
 */

/** The EV Spot booking a booking action made, by reference only. */
export const bookingResultSchema = z
  .object({
    bookingId: z.string().min(1),
    reference: z.string().optional(),
    bookingStatus: z.string().optional(),
    bookedAt: z.date().optional(),
    bookingFeePaise: z.number().optional(),
    /** The station's decision after the booking was made (see evspot/bookingDecision.ts), read from EV Spot once and kept. */
    ownerDecision: z.enum(["station_rejected", "station_cancelled"]).optional(),
    ownerReason: z.string().max(300).optional(),
    refundedPaise: z.number().int().min(0).optional(),
  })
  .strict();
export type BookingResult = z.infer<typeof bookingResultSchema>;

/** The EV Spot walk-in a walk-in action made, by reference only: its id and the status EV Spot reported (not inferred here). */
export const walkInResultSchema = z
  .object({
    walkInId: objectId,
    walkInStatus: z.string().min(1).max(40),
    requestedAt: z.date().optional(),
  })
  .strict();
export type WalkInResult = z.infer<typeof walkInResultSchema>;

export type ActionParams = BookingParams | WalkInParams;
export type ActionResult = BookingResult | WalkInResult;

/** Validates untrusted params for a kind (strict: unknown or missing keys are refused) and returns them canonical, with their hash. */
export function parseActionParams(kind: ActionKind, input: unknown): { params: ActionParams; paramsHash: string } {
  return kind === "walk_in" ? parseWalkInParams(input) : parseBookingParams(input);
}

/** The hash of params that are already canonical, by kind. */
export function hashActionParams(kind: ActionKind, params: ActionParams): string {
  return kind === "walk_in" ? walkInParamsHash(params as WalkInParams) : bookingParamsHash(params as BookingParams);
}

/** Validates a result for a kind (strict). */
export function parseActionResult(kind: ActionKind, input: unknown): ActionResult {
  return kind === "walk_in" ? walkInResultSchema.parse(input) : bookingResultSchema.parse(input);
}

/** Which kind a result belongs to, from the id it carries. Throws for a result that carries neither. */
export function resultKindOf(result: object): ActionKind {
  if ("walkInId" in result) return "walk_in";
  if ("bookingId" in result) return "booking";
  throw new Error("An action result must carry a bookingId or a walkInId.");
}

/** Whether params are stored exactly as the canonical form of themselves, and match the hash. Used before anything is stored. */
export function paramsAreCanonicalAndHashed(kind: ActionKind, params: unknown, paramsHash: string): boolean {
  let parsed: { params: ActionParams; paramsHash: string };
  try {
    parsed = parseActionParams(kind, params);
  } catch {
    return false;
  }
  const raw = params as Record<string, unknown>;
  const canonical = parsed.params as Record<string, unknown>;
  return Object.keys(canonical).every((k) => raw[k] === canonical[k]) && parsed.paramsHash === paramsHash;
}
