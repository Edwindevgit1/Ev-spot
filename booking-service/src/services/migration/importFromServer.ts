/*
 * Brings the bookings, booking requests and walk-ins made before this service existed over from the server's database.
 * It only ever inserts records this service does not have, so it can be run again. Nothing in the source is written.
 */
import type { Db, Document } from "mongodb";
import { BookingMeta, READY_ID } from "@/models/bookingMeta.model";
import { Booking } from "@/modules/booking/models/booking.model";
import { BookingRequest } from "@/modules/booking/models/bookingRequest.model";
import { WalkIn } from "@/modules/walkin/models/walkIn.model";
import type { Collection, IRecord } from "@/shared/db/documents";

export interface ImportedCollection {
  collection: string;
  /** Records in the source that this service did not have. */
  missing: number;
  inserted: number;
  /** Ids a unique index refused: this service already holds a record for the same slot, driver or request. */
  refused: string[];
}

const COLLECTIONS: [string, Collection<IRecord>][] = [
  ["bookings", Booking as unknown as Collection<IRecord>],
  ["booking_requests", BookingRequest as unknown as Collection<IRecord>],
  ["walk_in_sessions", WalkIn as unknown as Collection<IRecord>],
];

/** `source` is a MongoDB database: the old server's, or the one this service used before. It writes this service's PostgreSQL. */
export async function importFromServer(source: Db, options: { apply: boolean }): Promise<ImportedCollection[]> {
  const report: ImportedCollection[] = [];
  for (const [name, target] of COLLECTIONS) {
    const result: ImportedCollection = { collection: name, missing: 0, inserted: 0, refused: [] };
    // A record with a mirrorVersion is the server's old copy of one this service made: not something to bring over.
    for await (const row of source.collection<Document>(name).find({ mirrorVersion: { $exists: false } })) {
      if (await target.exists({ _id: row._id })) continue;
      result.missing++;
      if (!options.apply) continue;
      try {
        await target.insertOne(row);
        result.inserted++;
      } catch (e) {
        if ((e as { code?: number }).code !== 11000) throw e;
        result.refused.push(String(row._id));
      }
    }
    report.push(result);
  }
  // Every older booking is here now, so held booking fees may be swept (see ImportGate). A refused one is not, so not yet.
  if (options.apply && report.every((r) => r.refused.length === 0)) {
    await BookingMeta.updateOne({ _id: READY_ID }, { $setOnInsert: { source: "import", at: new Date() } }, { upsert: true });
  }
  return report;
}
