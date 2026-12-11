import { z } from "zod";
import { EVSPOT_ROUTES } from "../../shared/constants/routes.js";
import type { UpstreamCredentials } from "../auth/session/UpstreamCredentials.js";
import { EvSpotUnavailableError } from "./errors.js";
import type { IEvSpotClient } from "./interfaces/IEvSpotClient.js";

/*
 * The EV Spot endpoints the agent's tools use, with each answer checked against the shape the server documents. These
 * answers are the only source of vehicle, station, price, distance, availability and slot facts the agent ever uses.
 */

const connector = z.object({ type: z.string(), powerKw: z.number().optional() });

const vehicleSchema = z.object({
  id: z.string(),
  nickname: z.string(),
  registrationNumber: z.string().optional(),
  batteryKwh: z.number().optional(),
  connectorType: z.string(),
});
export type Vehicle = z.infer<typeof vehicleSchema>;

const nearbySchema = z.object({
  /** The most stations the server returns: the nearest ones. */
  limit: z.number().int().positive(),
  /** True when more stations fit the car than were returned: the list is the nearest few, not the whole network. */
  truncated: z.boolean(),
  stations: z.array(
    z.object({
      station: z.object({
        id: z.string(),
        code: z.string().optional(),
        name: z.string(),
        address: z.string(),
        latitude: z.number(),
        longitude: z.number(),
        connectors: z.array(connector),
        tariffPaisePerKwh: z.number(),
        status: z.string(),
      }),
      /** Straight-line distance, worked out by the EV Spot server. */
      distanceKm: z.number(),
      connectorPowerKw: z.number().optional(),
    }),
  ),
});
export type NearbyResult = z.infer<typeof nearbySchema>;
export type NearbyStation = NearbyResult["stations"][number];

const chargerSchema = z.object({
  chargerIndex: z.number().int(),
  chargerId: z.string(),
  connectorType: z.string(),
  powerKw: z.number().optional(),
  current: z.enum(["AC", "DC"]),
  compatibleWithCar: z.boolean().optional(),
  recordedOccupancy: z.enum(["free", "in_use", "reserved"]),
  occupancyReason: z.enum(["walk_in_session", "booking_in_progress", "booking_slot_now"]).optional(),
});
const availabilitySchema = z.object({
  checkedAt: z.string(),
  physicalAvailability: z.literal("not_verified"),
  notice: z.string(),
  stations: z.array(
    z.object({
      stationId: z.string(),
      stationCode: z.string().optional(),
      name: z.string(),
      tariffPaisePerKwh: z.number(),
      ownerReportedStatus: z.enum(["available", "busy", "offline"]),
      chargers: z.array(chargerSchema),
      summary: z.object({ chargers: z.number(), recordedFree: z.number(), compatible: z.number().optional(), recordedFreeCompatible: z.number().optional() }),
    }),
  ),
  unavailableStationIds: z.array(z.string()),
});
export type ChargerAvailability = z.infer<typeof availabilitySchema>;
export type StationAvailability = ChargerAvailability["stations"][number];

const slotListSchema = z.object({
  stationId: z.string(),
  date: z.string(),
  timeZone: z.string(),
  slotMinutes: z.number(),
  checkedAt: z.string(),
  chargers: z.array(
    z.object({
      chargerIndex: z.number().int(),
      chargerId: z.string(),
      connectorType: z.string(),
      powerKw: z.number().optional(),
      current: z.enum(["AC", "DC"]),
      slots: z.array(z.object({ startsAt: z.string(), endsAt: z.string() })),
      excluded: z.object({ past: z.number(), beyondWindow: z.number(), booked: z.number(), driverBusy: z.number() }),
    }),
  ),
});
export type SlotList = z.infer<typeof slotListSchema>;

/* ---------------- booking (Phase 5): quote, wallet balance, bookings, and the one write ---------------- */

const quoteSchema = z.object({
  batteryKwh: z.number(),
  socCurrent: z.number(),
  socTarget: z.number(),
  energyKwh: z.number(),
  tariffPaisePerKwh: z.number(),
  estimatedCostPaise: z.number(),
  estimatedMinutes: z.number().optional(),
  bookingFeePaise: z.number(),
  /** What is paid now: the booking fee only. */
  amountPaise: z.number(),
  chargerIndex: z.number().int(),
  chargerId: z.string(),
});
export type BookingQuote = z.infer<typeof quoteSchema>;

const walletSchema = z.object({ balancePaise: z.number() });

export const BOOKING_STATUSES = ["pending", "confirmed", "ongoing", "awaiting_payment", "completed", "cancelled", "rejected"] as const;
/** The part of a booking this service reads. Extra fields are ignored. */
const bookingSchema = z.object({
  id: z.string(),
  reference: z.string(),
  /** The idempotency key the booking was made with, if any. The agent finds its own booking by it. */
  clientRequestId: z.string().optional(),
  stationId: z.string(),
  stationName: z.string(),
  chargerId: z.string().optional(),
  startsAt: z.string(),
  endsAt: z.string(),
  bookedAt: z.string(),
  socCurrent: z.number().optional(),
  socTarget: z.number().optional(),
  energyKwh: z.number(),
  tariffPaisePerKwh: z.number(),
  bookingFeePaise: z.number(),
  estimatedCostPaise: z.number(),
  amountPaise: z.number(),
  refundedPaise: z.number(),
  paymentStatus: z.enum(["paid", "partially_refunded", "refunded"]),
  status: z.enum(BOOKING_STATUSES),
  statusNote: z.string().optional(),
});
export type EvSpotBooking = z.infer<typeof bookingSchema>;

/** POST /bookings with a clientRequestId: `replayed` says whether this returned a booking made earlier with the same key. */
const createdSchema = z.object({ booking: bookingSchema, replayed: z.boolean() });
export type CreatedBooking = z.infer<typeof createdSchema>;

/**
 * POST /bookings/requests/:key/close. Only `closed` proves that no booking exists under the key and none can ever be made
 * (EV Spot then refuses any request with the key). `created` comes with the booking when EV Spot still lists it.
 * `in_progress` and `unprovable` mean "not known yet".
 */
const closeRequestSchema = z.object({ outcome: z.enum(["closed", "created", "in_progress", "unprovable"]), booking: bookingSchema.optional() });
export type CloseRequestResult = z.infer<typeof closeRequestSchema>;

/** What the EV Spot server needs to place a booking. `clientRequestId` makes the call idempotent: it is required here. */
export interface CreateBookingRequest {
  stationId: string;
  carId: string;
  startsAt: string;
  socCurrent: number;
  socTarget: number;
  chargerIndex?: number;
  clientRequestId: string;
}

/** The longest a booking creation may take (wallet debit, insert and owner notice). More than an ordinary read. */
export const BOOKING_CREATE_TIMEOUT_MS = 15_000;

const routeSchema = z.object({ distanceMeters: z.number(), durationSeconds: z.number() });
export type DrivingRoute = z.infer<typeof routeSchema>;

export interface LatLng {
  lat: number;
  lng: number;
}

export interface IEvSpotApi {
  listCars(creds: UpstreamCredentials, requestId?: string): Promise<Vehicle[]>;
  nearbyStations(creds: UpstreamCredentials, carId: string, at: LatLng, requestId?: string): Promise<NearbyResult>;
  chargerAvailability(creds: UpstreamCredentials, stationIds: string[], carId?: string, requestId?: string): Promise<ChargerAvailability>;
  bookingSlots(creds: UpstreamCredentials, q: { stationId: string; carId: string; date: string; chargerIndex?: number }, requestId?: string): Promise<SlotList>;
  drivingRoute(creds: UpstreamCredentials, from: LatLng, to: LatLng, requestId?: string): Promise<DrivingRoute>;
}

/**
 * The booking calls. A separate interface from IEvSpotApi on purpose: the language model's tools are given IEvSpotApi only,
 * so nothing the model can reach is able to create a booking. Only the approval flow (Phase 5d) receives this one.
 */
export interface IEvSpotBookingApi {
  bookingQuote(creds: UpstreamCredentials, q: { stationId: string; carId: string; socCurrent: number; socTarget: number; chargerIndex?: number }, requestId?: string): Promise<BookingQuote>;
  walletBalance(creds: UpstreamCredentials, requestId?: string): Promise<{ balancePaise: number }>;
  listBookings(creds: UpstreamCredentials, requestId?: string): Promise<EvSpotBooking[]>;
  /**
   * Places a booking as the driver. Never retried here: a timeout or 5xx throws EvSpotUnavailableError, and the caller
   * (not this method) decides how to find out whether it happened, by repeating the same clientRequestId or by listing.
   */
  createBooking(creds: UpstreamCredentials, req: CreateBookingRequest, requestId?: string): Promise<CreatedBooking>;
  /** Asks EV Spot to settle a request key for good, if it can prove no booking exists or can still be made under it. Never creates one. */
  closeBookingRequest(creds: UpstreamCredentials, clientRequestId: string, requestId?: string): Promise<CloseRequestResult>;
}

const OBJECT_ID = /^[a-f0-9]{24}$/i;
const assertId = (id: string): string => {
  if (!OBJECT_ID.test(id)) throw new Error(`Not an EV Spot id: ${id}`);
  return id;
};

export class EvSpotApi implements IEvSpotApi, IEvSpotBookingApi {
  constructor(private _client: IEvSpotClient) {}

  /** The answer must have the documented shape; anything else is treated as the server being unavailable. */
  private async get<T>(schema: z.ZodType<T>, path: string, creds: UpstreamCredentials, query: Record<string, string | number | undefined>, requestId?: string): Promise<T> {
    const data = await this._client.request<unknown>({ path, query, credentials: creds, ...(requestId ? { requestId } : {}) });
    const parsed = schema.safeParse(data);
    if (!parsed.success) throw new EvSpotUnavailableError("bad_response");
    return parsed.data;
  }

  async listCars(creds: UpstreamCredentials, requestId?: string): Promise<Vehicle[]> {
    return (await this.get(z.object({ cars: z.array(vehicleSchema) }), EVSPOT_ROUTES.CARS, creds, {}, requestId)).cars;
  }

  async nearbyStations(creds: UpstreamCredentials, carId: string, at: LatLng, requestId?: string): Promise<NearbyResult> {
    return await this.get(nearbySchema, EVSPOT_ROUTES.NEARBY_STATIONS(assertId(carId)), creds, { lat: at.lat, lng: at.lng }, requestId);
  }

  async chargerAvailability(creds: UpstreamCredentials, stationIds: string[], carId?: string, requestId?: string): Promise<ChargerAvailability> {
    const ids = stationIds.map(assertId).join(",");
    return await this.get(availabilitySchema, EVSPOT_ROUTES.CHARGER_AVAILABILITY, creds, { ids, carId: carId ? assertId(carId) : undefined }, requestId);
  }

  async bookingSlots(creds: UpstreamCredentials, q: { stationId: string; carId: string; date: string; chargerIndex?: number }, requestId?: string): Promise<SlotList> {
    return await this.get(slotListSchema, EVSPOT_ROUTES.BOOKING_SLOTS, creds, { stationId: assertId(q.stationId), carId: assertId(q.carId), date: q.date, chargerIndex: q.chargerIndex }, requestId);
  }

  async bookingQuote(creds: UpstreamCredentials, q: { stationId: string; carId: string; socCurrent: number; socTarget: number; chargerIndex?: number }, requestId?: string): Promise<BookingQuote> {
    return await this.get(
      quoteSchema,
      EVSPOT_ROUTES.BOOKING_QUOTE,
      creds,
      { stationId: assertId(q.stationId), carId: assertId(q.carId), socCurrent: q.socCurrent, socTarget: q.socTarget, chargerIndex: q.chargerIndex },
      requestId,
    );
  }

  async walletBalance(creds: UpstreamCredentials, requestId?: string): Promise<{ balancePaise: number }> {
    return await this.get(walletSchema, EVSPOT_ROUTES.WALLET, creds, {}, requestId);
  }

  async listBookings(creds: UpstreamCredentials, requestId?: string): Promise<EvSpotBooking[]> {
    return (await this.get(z.object({ bookings: z.array(bookingSchema) }), EVSPOT_ROUTES.BOOKINGS, creds, {}, requestId)).bookings;
  }

  async createBooking(creds: UpstreamCredentials, req: CreateBookingRequest, requestId?: string): Promise<CreatedBooking> {
    const body = { ...req, stationId: assertId(req.stationId), carId: assertId(req.carId) };
    const data = await this._client.request<unknown>({
      method: "POST",
      path: EVSPOT_ROUTES.BOOKINGS,
      body,
      credentials: creds,
      timeoutMs: BOOKING_CREATE_TIMEOUT_MS,
      ...(requestId ? { requestId } : {}),
    });
    // A 2xx in another shape is not a booking we can report: it is treated as unavailable (outcome unknown), never as success.
    const parsed = createdSchema.safeParse(data);
    if (!parsed.success) throw new EvSpotUnavailableError("bad_response");
    return parsed.data;
  }

  async closeBookingRequest(creds: UpstreamCredentials, clientRequestId: string, requestId?: string): Promise<CloseRequestResult> {
    if (!/^[A-Za-z0-9-]{16,64}$/.test(clientRequestId)) throw new Error("Not a booking request key");
    const data = await this._client.request<unknown>({ method: "POST", path: EVSPOT_ROUTES.BOOKING_REQUEST_CLOSE(clientRequestId), body: {}, credentials: creds, ...(requestId ? { requestId } : {}) });
    const parsed = closeRequestSchema.safeParse(data);
    if (!parsed.success) throw new EvSpotUnavailableError("bad_response");
    return parsed.data;
  }

  async drivingRoute(creds: UpstreamCredentials, from: LatLng, to: LatLng, requestId?: string): Promise<DrivingRoute> {
    const route = await this.get(routeSchema.passthrough(), EVSPOT_ROUTES.ROUTE, creds, { from: `${from.lat},${from.lng}`, to: `${to.lat},${to.lng}`, mode: "driving" }, requestId);
    return { distanceMeters: route.distanceMeters, durationSeconds: route.durationSeconds };
  }
}
