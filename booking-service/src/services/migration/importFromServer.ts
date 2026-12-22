/*
 * Brings the bookings, booking requests and walk-ins made before this service existed over from the server's database.
 * It only ever inserts records this service does not have, so it can be run again. Nothing in the source is written.
 */
import type mongoose from "mongoose";

type Db = mongoose.mongo.Db;
type Row = mongoose.mongo.BSON.Document;

export interface ImportedCollection {
  collection: string;
  /** Records in the source that this service did not have. */
  missing: number;
  inserted: number;
  /** Ids a unique index refused: this service already holds a record for the same slot, driver or request. */
  refused: string[];
}

/** `mirrored`: the server keeps a copy of these, which this service then has to keep up to date. */
const COLLECTIONS = [
  { name: "bookings", mirrored: true },
  { name: "booking_requests", mirrored: false },
  { name: "walk_in_sessions", mirrored: true },
] as const;

export async function importFromServer(source: Db, target: Db, options: { apply: boolean }): Promise<ImportedCollection[]> {
  const report: ImportedCollection[] = [];
  for (const { name, mirrored } of COLLECTIONS) {
    const result: ImportedCollection = { collection: name, missing: 0, inserted: 0, refused: [] };
    // A record with a version is the server's copy of one this service made: not something to bring over.
    for await (const row of source.collection<Row>(name).find({ mirrorVersion: { $exists: false } })) {
      if (await target.collection<Row>(name).findOne({ _id: row._id }, { projection: { _id: 1 } })) continue;
      result.missing++;
      if (!options.apply) continue;
      try {
        // Marked as waiting to be sent, so the server's copy gets a version and the two stay in step from now on.
        await target.collection<Row>(name).insertOne({ ...row, ...(mirrored ? { mirrorVersion: 1, mirrorPending: true } : {}) });
        result.inserted++;
      } catch (e) {
        if ((e as { code?: number }).code !== 11000) throw e;
        result.refused.push(String(row._id));
      }
    }
    report.push(result);
  }
  return report;
}
