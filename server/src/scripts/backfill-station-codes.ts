/*
 * Gives every station saved before codes existed its code (EVS-000001, ...), oldest station first.
 *
 *   npm run stations:backfill-codes
 *
 * Safe to run again: stations that already have a code are skipped.
 */
import mongoose from "mongoose";
import ConnectDB from "../shared/config/db.js";
import { formatStationCode, Station, StationCounter } from "../modules/station/models/station.model.js";

const db = new ConnectDB();
await db.connect();
try {
  const missing = await Station.find({ $or: [{ code: { $exists: false } }, { code: null }] }, { _id: 1 })
    .sort({ createdAt: 1, _id: 1 })
    .lean();
  let done = 0;
  for (const { _id } of missing) {
    const counter = await StationCounter.findOneAndUpdate({ _id: "station" }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: "after" });
    await Station.updateOne({ _id, $or: [{ code: { $exists: false } }, { code: null }] }, { $set: { code: formatStationCode(counter.seq) } });
    done++;
  }
  console.log(`Assigned codes to ${done} station(s) (database: ${mongoose.connection.name}).`);
} finally {
  await db.disconnect();
}
