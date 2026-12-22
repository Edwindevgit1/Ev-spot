import { z } from "zod";

const objectId = z.string().regex(/^[a-f0-9]{24}$/, "Not a valid id.");

export const chargerSessionSchema = z.object({
  query: z.object({ stationId: objectId, chargerIndex: z.coerce.number().int().min(0).max(99) }),
});

export const sessionEnergySchema = z.object({
  body: z.object({ kind: z.enum(["booking", "walk_in"]), id: objectId, consumedKwh: z.number().min(0).max(1000) }).strict(),
});
