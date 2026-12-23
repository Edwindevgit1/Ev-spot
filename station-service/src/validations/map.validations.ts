import { z } from "zod";
import { MAP_MESSAGES, NEARBY_MESSAGES } from "@/constants/messages";
import type { LatLng } from "@/dtos/map.dto";

/** "9.93,76.26" -> [9.93, 76.26], with range checks. */
const latLng = z
  .string({ error: MAP_MESSAGES.COORDS_INVALID })
  .regex(/^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/, MAP_MESSAGES.COORDS_INVALID)
  .transform((s) => s.split(",").map(Number) as LatLng)
  .refine(([lat, lng]) => Math.abs(lat) <= 90 && Math.abs(lng) <= 180, MAP_MESSAGES.COORDS_INVALID);

export const routeQuery = z.object({
  from: latLng,
  to: latLng,
  /** Driving unless the driver asks for a walk. */
  mode: z.enum(["driving", "walking"]).default("driving"),
});

const fourNumbers = (s: string): [number, number, number, number] => {
  const [a = NaN, b = NaN, c = NaN, d = NaN] = s.split(",").map(Number);
  return [a, b, c, d];
};

/** "west,south,east,north" -> numbers, with range checks. West may be greater than east when the box crosses the date line. */
export const bboxQuery = z.object({
  bbox: z
    .string({ error: MAP_MESSAGES.BBOX_INVALID })
    .regex(/^-?\d+(\.\d+)?,-?\d+(\.\d+)?,-?\d+(\.\d+)?,-?\d+(\.\d+)?$/, MAP_MESSAGES.BBOX_INVALID)
    .refine((s) => {
      const [w, so, e, n] = fourNumbers(s);
      return Math.abs(w) <= 180 && Math.abs(e) <= 180 && Math.abs(so) <= 90 && Math.abs(n) <= 90 && so <= n;
    }, MAP_MESSAGES.BBOX_INVALID)
    .transform((s) => {
      const [west, south, east, north] = fourNumbers(s);
      return { west, south, east, north };
    }),
});

/** The driver's location, as query numbers. */
export const nearbyQuery = z.object({
  lat: z.coerce.number({ error: NEARBY_MESSAGES.LOCATION_INVALID }).min(-90, NEARBY_MESSAGES.LOCATION_INVALID).max(90, NEARBY_MESSAGES.LOCATION_INVALID),
  lng: z.coerce.number({ error: NEARBY_MESSAGES.LOCATION_INVALID }).min(-180, NEARBY_MESSAGES.LOCATION_INVALID).max(180, NEARBY_MESSAGES.LOCATION_INVALID),
});
