/*
 * This server's read-only copy of bookings and walk-ins. The booking service sends each one whenever it changes; this keeps
 * the newest version. The admin's dashboard and activity pages and the money report read the copy.
 */
import type { Document } from "mongodb";
import { Booking } from "../../booking/models/booking.model.js";
import { WalkIn } from "../../walkin/models/walkIn.model.js";

const COPIES = { booking: Booking, walk_in: WalkIn } as const;
export type SessionKind = keyof typeof COPIES;

export const isSessionKind = (value: unknown): value is SessionKind => value === "booking" || value === "walk_in";

/** False when this server already has this version or a newer one. */
export async function storeSessionCopy(kind: SessionKind, record: Document & { mirrorVersion: number }): Promise<boolean> {
  try {
    // Straight to the collection: the record is stored exactly as the booking service holds it. A copy made before the
    // booking service existed has no version, and is replaced.
    await COPIES[kind].collection.replaceOne({ _id: record._id, $or: [{ mirrorVersion: { $lt: record.mirrorVersion } }, { mirrorVersion: { $exists: false } }] }, record, { upsert: true });
    return true;
  } catch (e) {
    // The upsert found no older copy to replace, and the id is taken: the copy here is as new or newer.
    if ((e as { code?: number }).code === 11000) return false;
    throw e;
  }
}
