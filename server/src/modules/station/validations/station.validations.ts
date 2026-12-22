import { z } from "zod";
import { MAP_MESSAGES } from "../../../shared/constants/messages.js";

const fourNumbers = (s: string): [number, number, number, number] => {
  const [a = NaN, b = NaN, c = NaN, d = NaN] = s.split(",").map(Number);
  return [a, b, c, d];
};

/** "west,south,east,north" -> numbers, with range checks. West may be greater than east when the box crosses the date line. */
const bboxQuery = z.object({
  bbox: z
    .string({ error: MAP_MESSAGES.BBOX_INVALID })
    .regex(/^-?\d+(\.\d+)?,-?\d+(\.\d+)?,-?\d+(\.\d+)?,-?\d+(\.\d+)?$/, MAP_MESSAGES.BBOX_INVALID)
    .refine((s) => {
      const [w, so, e, n] = fourNumbers(s);
      return Math.abs(w) <= 180 && Math.abs(e) <= 180 && Math.abs(so) <= 90 && Math.abs(n) <= 90 && so <= n;
    }, MAP_MESSAGES.BBOX_INVALID),
});

export const approvedInBoxSchema = z.object({ query: bboxQuery });

export interface IBox {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** Express 5 makes req.query read-only, so the controller parses it again for typed values. */
export const parseBbox = (query: unknown): IBox => {
  const [west, south, east, north] = fourNumbers(bboxQuery.parse(query).bbox);
  return { west, south, east, north };
};
