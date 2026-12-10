import { z } from "zod";
import { MAP_MESSAGES } from "../../../shared/constants/messages.js";
import type { IRouteQueryDTO, LatLng } from "../dtos/map.dto.js";

/** "9.93,76.26" -> [9.93, 76.26], with range checks. */
const latLng = z
  .string({ error: MAP_MESSAGES.COORDS_INVALID })
  .regex(/^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/, MAP_MESSAGES.COORDS_INVALID)
  .transform((s) => s.split(",").map(Number) as LatLng)
  .refine(([lat, lng]) => Math.abs(lat) <= 90 && Math.abs(lng) <= 180, MAP_MESSAGES.COORDS_INVALID);

const routeQuery = z.object({
  from: latLng,
  to: latLng,
  /** Driving unless the driver asks for a walk. */
  mode: z.enum(["driving", "walking"]).default("driving"),
});

export const routeSchema = z.object({ query: routeQuery });

/** Express 5 makes req.query read-only, so the controller parses it again here for typed values. */
export const parseRouteQuery = (query: unknown): IRouteQueryDTO => routeQuery.parse(query);
