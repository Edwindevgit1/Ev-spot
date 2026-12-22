import { z } from "zod";
import { SESSION_KINDS } from "@/models/chargingRecord.model";

/** The meter's running total in watt-hours, as a charger's energy meter counts it. */
const meterWh = z.number().int().min(0).max(1_000_000_000_000);
const socPercent = z.number().min(0).max(100).optional();

export const startSchema = z.object({ body: z.object({ meterWh, socPercent }).strict() });
export const meterSchema = z.object({ body: z.object({ meterWh, socPercent, powerKw: z.number().min(0).max(1000).optional() }).strict() });
export const stopSchema = startSchema;

export const sessionParamsSchema = z.object({
  params: z.object({ kind: z.enum(SESSION_KINDS), id: z.string().regex(/^[a-f0-9]{24}$/, "Not a valid id.") }),
});
