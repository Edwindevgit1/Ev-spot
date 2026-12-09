import { z } from "zod";
import { CAR_MESSAGES } from "../../../shared/constants/messages.js";
import { CONNECTOR_TYPES } from "../../station/models/station.model.js";

/** Letters, digits, spaces and dashes, e.g. KL-07-AB-1234 or KL 07 AB 1234. */
const REGISTRATION_RE = /^[A-Z0-9][A-Z0-9 -]{3,18}$/;

/** What a driver enters for a car. */
const carFields = z.object({
  nickname: z.string({ error: CAR_MESSAGES.NICKNAME_REQUIRED }).trim().min(1, CAR_MESSAGES.NICKNAME_REQUIRED).max(40, CAR_MESSAGES.NICKNAME_TOO_LONG),
  registrationNumber: z
    .string({ error: CAR_MESSAGES.REGISTRATION_INVALID })
    .trim()
    .transform((r) => r.toUpperCase())
    .refine((r) => REGISTRATION_RE.test(r), CAR_MESSAGES.REGISTRATION_INVALID),
  batteryKwh: z.number({ error: CAR_MESSAGES.BATTERY_INVALID }).min(1, CAR_MESSAGES.BATTERY_INVALID).max(300, CAR_MESSAGES.BATTERY_INVALID),
  connectorType: z.enum(CONNECTOR_TYPES, { error: CAR_MESSAGES.CONNECTOR_REQUIRED }),
});

export const createCarSchema = z.object({ body: carFields.strict() });
export const updateCarSchema = z.object({ body: carFields.partial().strict() });

/** The driver's location, as query numbers. */
export const nearbyQuerySchema = z.object({
  query: z.object({
    lat: z.coerce.number({ error: CAR_MESSAGES.LOCATION_INVALID }).min(-90, CAR_MESSAGES.LOCATION_INVALID).max(90, CAR_MESSAGES.LOCATION_INVALID),
    lng: z.coerce.number({ error: CAR_MESSAGES.LOCATION_INVALID }).min(-180, CAR_MESSAGES.LOCATION_INVALID).max(180, CAR_MESSAGES.LOCATION_INVALID),
  }),
});
