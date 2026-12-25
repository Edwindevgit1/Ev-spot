/*
 * Brings the bookings, booking requests and walk-ins made before this service existed over from the server's database.
 * It only ever inserts records this service does not have, so it can be run again. Nothing in the source is written.
 */
import type { Db, Document } from "mongodb";
import type { IBookingRequest } from "../bookings/domain/booking-request";
import type { IBooking } from "../bookings/domain/booking";
import { bookingRequestEntity } from "../bookings/infrastructure/persistence/relational/entities/booking-request.entity";
import { bookingEntity } from "../bookings/infrastructure/persistence/relational/entities/booking.entity";
import { Collection } from "../database/collection";
import type { DatabaseService } from "../database/database.service";
import type { IRecord } from "../utils/types/record.type";
import type { IWalkIn } from "../walk-ins/domain/walk-in";
import { walkInEntity } from "../walk-ins/infrastructure/persistence/relational/entities/walk-in.entity";
import type { IBookingMeta } from "./domain/booking-meta";
import { bookingMetaEntity } from "./infrastructure/persistence/relational/entities/booking-meta.entity";
import { BookingMetaRelationalRepository } from "./infrastructure/persistence/relational/repositories/booking-meta.repository";

export interface ImportedCollection {
  collection: string;
  /** Records in the source that this service did not have. */
  missing: number;
  inserted: number;
  /** Ids a unique index refused: this service already holds a record for the same slot, driver or request. */
  refused: string[];
}

/** `source` is a MongoDB database: the old server's, or the one this service used before. It writes this service's PostgreSQL. */
export async function importFromServer(database: DatabaseService, source: Db, options: { apply: boolean }): Promise<ImportedCollection[]> {
  // The old collections have the names of this service's tables.
  const targets: [string, Collection<IRecord>][] = [
    [bookingEntity.table, new Collection<IBooking>(bookingEntity, database) as unknown as Collection<IRecord>],
    [bookingRequestEntity.table, new Collection<IBookingRequest>(bookingRequestEntity, database) as unknown as Collection<IRecord>],
    [walkInEntity.table, new Collection<IWalkIn>(walkInEntity, database) as unknown as Collection<IRecord>],
  ];
  const report: ImportedCollection[] = [];
  for (const [name, target] of targets) {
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
  // Every older booking is here now, so held booking fees may be swept (see ImportGateService). A refused one is not, so not yet.
  if (options.apply && report.every((r) => r.refused.length === 0)) {
    await new BookingMetaRelationalRepository(new Collection<IBookingMeta>(bookingMetaEntity, database)).markReady("import");
  }
  return report;
}
