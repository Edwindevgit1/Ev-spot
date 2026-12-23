/*
 * Brings what the old server's database still holds of stations over: drivers' favorite stations, and any station this
 * service does not have (ones listed before it existed). It only ever inserts, so it can be run again. Nothing in the
 * source is written.
 */
import type mongoose from "mongoose";

type Db = mongoose.mongo.Db;
type Row = mongoose.mongo.BSON.Document;

export interface ImportReport {
  /** Records in the source that this service did not have. */
  stations: { missing: number; inserted: number };
  favorites: { missing: number; inserted: number };
}

const CODE = /^EVS-(\d+)$/;

export async function importFromServer(source: Db, target: Db, options: { apply: boolean }): Promise<ImportReport> {
  const report: ImportReport = { stations: { missing: 0, inserted: 0 }, favorites: { missing: 0, inserted: 0 } };
  const stations = target.collection<Row>("stations");

  // A station its owner deleted stays deleted.
  const deleted = new Set((await source.collection<Row>("ev_station_tombstones").find({}).toArray()).map((t) => String(t._id)));
  const numberOf = (code: unknown) => Number(CODE.exec(String(code ?? ""))?.[1] ?? 0);
  let highest = 0;
  for (const row of await stations.find({}, { projection: { code: 1 } }).toArray()) highest = Math.max(highest, numberOf(row.code));
  for (const row of await source
    .collection<Row>("ev_stations")
    .find({}, { projection: { code: 1 } })
    .toArray())
    highest = Math.max(highest, numberOf(row.code));

  for await (const row of source.collection<Row>("ev_stations").find({})) {
    if (deleted.has(String(row._id)) || (await stations.findOne({ _id: row._id }, { projection: { _id: 1 } }))) continue;
    report.stations.missing++;
    if (!options.apply) continue;
    // A code this service has since given to another station, or none at all: the next free one.
    const taken = !row.code || (await stations.findOne({ code: row.code }, { projection: { _id: 1 } }));
    const code = taken ? `EVS-${String(++highest).padStart(6, "0")}` : row.code;
    const version = Number(row.syncVersion ?? 1);
    await stations.insertOne({
      reviewHistory: [],
      reviewNote: "",
      blockReason: "",
      blocked: false,
      ...row,
      code,
      // The owner was told about it when it happened.
      syncVersion: version,
      syncedVersion: version,
      noticed: { blocked: !!row.blocked, ...(row.reviewedAt ? { reviewedAt: row.reviewedAt } : {}) },
    });
    report.stations.inserted++;
  }
  if (options.apply && highest > 0) await target.collection<Row>("counters").updateOne({ _id: "station" as never }, { $max: { seq: highest } }, { upsert: true });

  const favorites = target.collection<Row>("user_favorite_stations");
  for await (const row of source.collection<Row>("user_favorite_stations").find({})) {
    if (await favorites.findOne({ userId: row.userId, stationId: row.stationId }, { projection: { _id: 1 } })) continue;
    report.favorites.missing++;
    if (!options.apply) continue;
    await favorites.insertOne({ ...row });
    report.favorites.inserted++;
  }
  return report;
}
