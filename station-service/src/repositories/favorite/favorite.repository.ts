import mongoose from "mongoose";
import type { IFavoriteRepository } from "@/interfaces/service/favorite/IFavoriteService";
import { FavoriteStation } from "@/models/favorite/favorite.model";

/** MongoDB's code for a unique-index violation: the station was saved by a concurrent request. */
const DUPLICATE_KEY = 11000;

export class FavoriteRepository implements IFavoriteRepository {
  async listStationIds(userId: string): Promise<string[]> {
    // Newest first, so the list reads like the order the driver saved them in.
    const rows = await FavoriteStation.find({ userId }).sort({ createdAt: -1 }).select("stationId").lean();
    return rows.map((r) => r.stationId.toString());
  }

  async add(userId: string, stationId: string): Promise<void> {
    try {
      await FavoriteStation.updateOne({ userId, stationId }, { $setOnInsert: { userId, stationId } }, { upsert: true });
    } catch (err) {
      // Two taps at once can both try to insert. The row exists either way, which is what was asked for.
      if (!(err instanceof mongoose.mongo.MongoServerError && err.code === DUPLICATE_KEY)) throw err;
    }
  }

  async remove(userId: string, stationId: string): Promise<void> {
    if (!mongoose.isValidObjectId(stationId)) return;
    await FavoriteStation.deleteOne({ userId, stationId });
  }
}
