import { z } from "zod";
import { CONNECTOR_TYPES, PROVIDER_TYPES, REVIEW_STATUSES, STATION_STATUSES } from "../models/station.model.js";

const id = z.string().regex(/^[a-f0-9]{24}$/, "Must be an id.");
const version = z.number().int().positive();

/** Sent by the station service: one version of a station, or the id of a deleted one. */
export const stationSyncSchema = z.object({
  body: z.union([
    z.strictObject({ version, deletedId: id }),
    z.strictObject({
      version,
      station: z.object({
        id,
        ownerId: id,
        code: z.string().min(1).max(20),
        name: z.string().min(1).max(80),
        address: z.string().min(1).max(200),
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
        connectors: z
          .array(z.object({ type: z.enum(CONNECTOR_TYPES), powerKw: z.number().min(0).max(500).optional() }))
          .min(1)
          .max(6),
        tariffPaisePerKwh: z.number().int().positive().optional(),
        status: z.enum(STATION_STATUSES),
        providerType: z.enum(PROVIDER_TYPES),
        reviewStatus: z.enum(REVIEW_STATUSES),
        reviewNote: z.string().max(500),
        reviewedAt: z.iso.datetime().optional(),
        blocked: z.boolean(),
        blockReason: z.string().max(500),
        createdAt: z.iso.datetime(),
        updatedAt: z.iso.datetime(),
      }),
    }),
  ]),
});
