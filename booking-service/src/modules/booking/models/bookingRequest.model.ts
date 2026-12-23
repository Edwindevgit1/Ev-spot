import type { ObjectId } from "bson";
import { Collection, type IRecord } from "../../../shared/db/documents";

/**
 * A booking request that carries an idempotency key, while it is being carried out. It makes one request at a time own a key
 * (the lease), and fixes the id of the booking the request will create, so every retry saves the same booking.
 * processing: a worker owns it until `leaseUntil`; after that a retry may take it over. done: the booking is saved.
 * failed: refused for good and everything given back; a new request with the same key may start again.
 * closed: terminal, set only by closeRequest when it is provable that no booking exists or can still be made under the key.
 *   No request with the key is ever carried out again.
 */
export interface IBookingRequest extends IRecord {
  userId: ObjectId;
  clientRequestId: string;
  requestHash: string;
  state: "processing" | "done" | "failed" | "closed";
  /** The id the booking is (or was) saved under. Fixed when the request is first seen. */
  bookingId: ObjectId;
  /**
   * The generation: it only grows, and every time a worker takes the request (the first, a takeover after the lease ran out,
   * or a restart after a refusal) it goes up by one. Every write a worker makes is conditional on its generation still being
   * this one, and the wallet records the generation too, so a worker that was slow past its lease cannot change anything.
   */
  gen: number;
  /** How many workers have ever taken the request (the first, each takeover, each restart). Absent on records made before it was counted. */
  claims?: number;
  leaseUntil: Date;
  /** When a finished request may be forgotten. Absent while it is being carried out: an unresolved claim is never removed. */
  expiresAt?: Date;
  createdAt: Date;
}

/** How long a finished request is remembered, from when it finished. The booking itself keeps the key for good, so replays do not depend on this. */
export const BOOKING_REQUEST_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/* Table `booking_requests`. Owned by the booking module. A finished one is removed once it has expired (see purgeExpired). */
export const BookingRequest = new Collection<IBookingRequest>({
  table: "booking_requests",
  ids: ["userId", "bookingId"],
  dates: ["leaseUntil", "expiresAt", "createdAt"],
  uniques: [{ name: "booking_requests_key", fields: ["userId", "clientRequestId"] }],
  indexes: [{ name: "booking_requests_expiry", sql: "((doc ->> 'expiresAt'))" }],
  enums: { state: ["processing", "done", "failed", "closed"] },
  required: ["userId", "clientRequestId", "requestHash", "state", "bookingId", "gen", "leaseUntil"],
  timestamps: "created",
});
