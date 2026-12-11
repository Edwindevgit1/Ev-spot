import { z } from "zod";

/**
 * What the driver was shown when the walk-in request was proposed: facts EV Spot's own read APIs gave for this station and
 * this car at `checkedAt`. A snapshot of what was approved, not a record of the station, the car or a charger, and never an
 * input to anything: the request that is sent is built from the immutable params only.
 *
 * Deliberately absent, because a walk-in has none of it when asked for: a charger (the owner picks it later), a slot, battery
 * levels, a fee, a wallet balance, an estimate. The charger list carries no id or index, so it can't be read as a choice.
 * Address, coordinates and distance are not here either: EV Spot's station-availability read does not return them.
 */
export const walkInDisplaySchema = z
  .object({
    stationName: z.string().min(1).max(120),
    stationCode: z.string().max(20).optional(),
    carLabel: z.string().min(1).max(120),
    carConnectorType: z.string().min(1).max(20),
    /** The station's price per kWh, as EV Spot lists it. What is paid is the exact energy delivered, after charging. */
    tariffPaisePerKwh: z.number().nonnegative(),
    /** Set by hand by the station owner; not checked against anything. */
    ownerReportedStatus: z.enum(["available", "busy", "offline"]),
    /** Counts of the station's chargers from EV Spot's records of sessions and bookings now. Not a live reading. */
    chargers: z.object({ total: z.number().int().min(0), recordedFree: z.number().int().min(0), compatible: z.number().int().min(0), recordedFreeCompatible: z.number().int().min(0) }).strict(),
    /** The chargers that fit the car, one entry each, by connector only. */
    compatibleChargers: z
      .array(
        z
          .object({
            connectorType: z.string().min(1).max(20),
            powerKw: z.number().nonnegative().optional(),
            current: z.enum(["AC", "DC"]),
            recordedOccupancy: z.enum(["free", "in_use", "reserved"]),
          })
          .strict(),
      )
      .max(21),
    checkedAt: z.date(),
  })
  .strict();
export type WalkInDisplay = z.infer<typeof walkInDisplaySchema>;
