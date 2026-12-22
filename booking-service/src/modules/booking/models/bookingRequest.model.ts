import { type Document, Schema, type Types } from "mongoose";
import { defineModel } from "../../../shared/utils/defineModel";

/**
 * A booking request that carries an idempotency key, while it is being carried out. It makes one request at a time own a key
 * (the lease), and fixes the id of the booking the request will create, so every retry saves the same booking.
 * processing: a worker owns it until `leaseUntil`; after that a retry may take it over. done: the booking is saved.
 * failed: refused for good and everything given back; a new request with the same key may start again.
 * closed: terminal, set only by closeRequest when it is provable that no booking exists or can still be made under the key.
 *   No request with the key is ever carried out again.
 */
export interface IBookingRequest extends Document {
  userId: Types.ObjectId;
  clientRequestId: string;
  requestHash: string;
  state: "processing" | "done" | "failed" | "closed";
  /** The id the booking is (or was) saved under. Fixed when the request is first seen. */
  bookingId: Types.ObjectId;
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

/* Collection `booking_requests`. Owned by the booking module. */
const bookingRequestSchema = new Schema<IBookingRequest>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    clientRequestId: { type: String, required: true, maxlength: 64 },
    requestHash: { type: String, required: true, maxlength: 64 },
    state: { type: String, enum: ["processing", "done", "failed", "closed"], required: true },
    bookingId: { type: Schema.Types.ObjectId, required: true },
    gen: { type: Number, required: true },
    claims: { type: Number, min: 0 },
    leaseUntil: { type: Date, required: true },
    expiresAt: { type: Date },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: "booking_requests" },
);
bookingRequestSchema.index({ userId: 1, clientRequestId: 1 }, { unique: true });
bookingRequestSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const BookingRequest = defineModel<IBookingRequest>("BookingRequest", bookingRequestSchema);
