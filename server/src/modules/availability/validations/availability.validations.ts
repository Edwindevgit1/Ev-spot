import { z } from "zod";
import { AVAILABILITY_MESSAGES } from "../../../shared/constants/messages.js";

const OBJECT_ID = /^[a-f0-9]{24}$/i;
export const MAX_AVAILABILITY_STATIONS = 20;

/** "id1,id2" -> unique ids, 1 to 20, each a station id. */
const ids = z
  .string({ error: AVAILABILITY_MESSAGES.IDS_INVALID })
  .transform((s) => [...new Set(s.split(",").map((x) => x.trim().toLowerCase()))])
  .refine((list) => list.length >= 1 && list.length <= MAX_AVAILABILITY_STATIONS && list.every((id) => OBJECT_ID.test(id)), AVAILABILITY_MESSAGES.IDS_INVALID);

const availabilityQuery = z.object({
  ids,
  carId: z.string().regex(OBJECT_ID, AVAILABILITY_MESSAGES.CAR_INVALID).optional(),
});

export const availabilityQuerySchema = z.object({ query: availabilityQuery });

/** Express 5 makes req.query read-only, so the controller parses it again for typed values. */
export const parseAvailabilityQuery = (query: unknown) => availabilityQuery.parse(query);
