import { Station } from "@/models/station/station.model";

/**
 * Stations saved before this service told owners things itself: what the server had taken, the owner has been told. Deleted
 * stations that were waiting for the server are removed. Safe to run on every start.
 */
export async function prepareStations(): Promise<void> {
  await Station.collection.deleteMany({ deletedAt: { $exists: true } });
  await Station.collection.updateMany({ noticed: { $exists: false }, syncedVersion: { $gt: 0 }, $expr: { $eq: ["$syncedVersion", "$syncVersion"] } }, [
    { $set: { noticed: { $cond: [{ $ifNull: ["$reviewedAt", false] }, { blocked: { $ifNull: ["$blocked", false] }, reviewedAt: "$reviewedAt" }, { blocked: { $ifNull: ["$blocked", false] } }] } } },
  ]);
}
