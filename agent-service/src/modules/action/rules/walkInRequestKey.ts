import { createHash } from "node:crypto";

/** What EV Spot's POST /walk-ins accepts as a clientRequestId (the same format as a booking's). */
export const WALK_IN_REQUEST_KEY_PATTERN = /^[A-Za-z0-9-]{16,64}$/;

/**
 * The idempotency key a walk-in action is sent to EV Spot with. A pure function of two immutable fields of the stored action,
 * its own id and its driver's id, so it:
 *  - exists before anything is sent, and is the same for the first approval, a retry, a lost-claim recovery, a reconciliation
 *    and a restart: nothing is generated, stored or kept in memory, so concurrent workers cannot use different keys;
 *  - is unique per action and driver (EV Spot also scopes it to the driver), and cannot collide with a booking's key, which is
 *    the plain action id;
 *  - is not the action's public id (the web app is never sent it), and is 64 hex characters, which the server accepts.
 */
export function walkInRequestKey(a: { _id: unknown; driverId: unknown }): string {
  return createHash("sha256")
    .update(`walk-in:${String(a.driverId)}:${String(a._id)}`)
    .digest("hex");
}
