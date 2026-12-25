import type { CollectionSpec } from "../../../../../database/collection";

/* Table `booking_requests`. Owned by the booking module. A finished one is removed once it has expired (see purgeExpired). */
export const bookingRequestEntity: CollectionSpec = {
  table: "booking_requests",
  ids: ["userId", "bookingId"],
  dates: ["leaseUntil", "expiresAt", "createdAt"],
  uniques: [{ name: "booking_requests_key", fields: ["userId", "clientRequestId"] }],
  indexes: [{ name: "booking_requests_expiry", sql: "((doc ->> 'expiresAt'))" }],
  enums: { state: ["processing", "done", "failed", "closed"] },
  required: ["userId", "clientRequestId", "requestHash", "state", "bookingId", "gen", "leaseUntil"],
  timestamps: "created",
};
