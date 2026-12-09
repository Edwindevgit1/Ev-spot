import { z } from "zod";
import { CONNECTOR_TYPES, MAX_TARIFF_PAISE_PER_KWH, MIN_TARIFF_PAISE_PER_KWH, PROVIDER_TYPES, OWNER_STATUSES, REVIEW_STATUSES } from "../models/station.model.js";
import { MAP_MESSAGES, STATION_MESSAGES } from "../../../shared/constants/messages.js";

const connector = z
  .object({
    type: z.enum(CONNECTOR_TYPES, { error: STATION_MESSAGES.CONNECTOR_INVALID }),
    powerKw: z.number({ error: STATION_MESSAGES.CONNECTOR_INVALID }).positive(STATION_MESSAGES.CONNECTOR_INVALID).max(500, STATION_MESSAGES.CONNECTOR_INVALID).optional(),
  })
  .strict();

const stationBody = z
  .object({
    name: z.string({ error: STATION_MESSAGES.NAME_INVALID }).trim().min(2, STATION_MESSAGES.NAME_INVALID).max(80, STATION_MESSAGES.NAME_INVALID),
    address: z.string({ error: STATION_MESSAGES.ADDRESS_INVALID }).trim().min(5, STATION_MESSAGES.ADDRESS_INVALID).max(200, STATION_MESSAGES.ADDRESS_INVALID),
    latitude: z.number({ error: STATION_MESSAGES.LOCATION_INVALID }).min(-90, STATION_MESSAGES.LOCATION_INVALID).max(90, STATION_MESSAGES.LOCATION_INVALID),
    longitude: z.number({ error: STATION_MESSAGES.LOCATION_INVALID }).min(-180, STATION_MESSAGES.LOCATION_INVALID).max(180, STATION_MESSAGES.LOCATION_INVALID),
    connectors: z.array(connector, { error: STATION_MESSAGES.CONNECTOR_INVALID }).min(1, STATION_MESSAGES.CONNECTOR_INVALID).max(6, STATION_MESSAGES.CONNECTOR_INVALID),
    providerType: z.enum(PROVIDER_TYPES, { error: STATION_MESSAGES.PROVIDER_INVALID }),
    /** Price per kWh in paise. Left out, a new station charges the default. */
    tariffPaisePerKwh: z
      .number({ error: STATION_MESSAGES.TARIFF_INVALID })
      .int(STATION_MESSAGES.TARIFF_INVALID)
      .min(MIN_TARIFF_PAISE_PER_KWH, STATION_MESSAGES.TARIFF_INVALID)
      .max(MAX_TARIFF_PAISE_PER_KWH, STATION_MESSAGES.TARIFF_INVALID)
      .optional(),
    status: z.enum(OWNER_STATUSES, { error: STATION_MESSAGES.STATUS_INVALID }).optional(),
  })
  .strict();

export const createStationSchema = z.object({
  body: stationBody,
});

/** Every field is optional on edit. Only the fields sent are changed. */
export const updateStationSchema = z.object({
  params: z.object({ id: z.string().min(1) }),
  body: stationBody.partial(),
});

/** An admin's decision. A note is required unless the station is approved. */
export const reviewStationSchema = z.object({
  params: z.object({ id: z.string().min(1) }),
  body: z
    .object({
      decision: z.enum(["approved", "rejected", "needs_correction"] as const, { error: STATION_MESSAGES.REVIEW_INVALID }),
      note: z.string({ error: STATION_MESSAGES.NOTE_INVALID }).trim().max(500, STATION_MESSAGES.NOTE_INVALID).optional(),
    })
    .strict()
    .refine((b) => b.decision === "approved" || (b.note ?? "").length > 0, { message: STATION_MESSAGES.NOTE_REQUIRED, path: ["note"] }),
});

/** An admin must say why a station is blocked. The owner sees the reason. */
export const blockStationSchema = z.object({
  params: z.object({ id: z.string().min(1) }),
  body: z
    .object({
      reason: z.string({ error: STATION_MESSAGES.BLOCK_REASON_INVALID }).trim().min(3, STATION_MESSAGES.BLOCK_REASON_INVALID).max(500, STATION_MESSAGES.BLOCK_REASON_INVALID),
    })
    .strict(),
});

export const listReviewQuerySchema = z.object({
  query: z.object({
    status: z.enum(REVIEW_STATUSES, { error: STATION_MESSAGES.REVIEW_QUEUE_FILTER_INVALID }).optional(),
  }),
});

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
