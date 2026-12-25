import type { Model } from "mongoose";
import type { UserSchemaClass } from "./entities/user.schema";

/**
 * Accounts saved before this service told people things itself: what the server had taken, the person has been told, so
 * nobody is welcomed twice. Safe to run on every start.
 */
export async function prepareAccounts(userModel: Model<UserSchemaClass>): Promise<void> {
  await userModel.collection.updateMany({ noticed: { $exists: false }, syncedVersion: { $gte: 1 } }, [
    { $set: { noticed: { role: "$role", blocked: { $ifNull: ["$blocked", false] }, ownerStatus: "$ownerStatus" }, syncedVersion: "$syncVersion" } },
  ]);
}
