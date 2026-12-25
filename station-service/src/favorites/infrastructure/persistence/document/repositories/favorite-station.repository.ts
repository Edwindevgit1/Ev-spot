import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import mongoose, { type Model } from "mongoose";
import type { FavoriteStationRepository } from "../../favorite-station.repository";
import { FavoriteStationSchemaClass } from "../entities/favorite-station.schema";

/** MongoDB's code for a unique-index violation: the station was saved by a concurrent request. */
const DUPLICATE_KEY = 11000;

@Injectable()
export class FavoriteStationDocumentRepository implements FavoriteStationRepository {
  constructor(@InjectModel(FavoriteStationSchemaClass.name) private readonly favoriteStationModel: Model<FavoriteStationSchemaClass>) {}

  async listStationIds(userId: string): Promise<string[]> {
    // Newest first, so the list reads like the order the driver saved them in.
    const rows = await this.favoriteStationModel.find({ userId }).sort({ createdAt: -1 }).select("stationId").lean();
    return rows.map((r) => r.stationId.toString());
  }

  async add(userId: string, stationId: string): Promise<void> {
    try {
      await this.favoriteStationModel.updateOne({ userId, stationId }, { $setOnInsert: { userId, stationId } }, { upsert: true });
    } catch (err) {
      // Two taps at once can both try to insert. The row exists either way, which is what was asked for.
      if (!(err instanceof mongoose.mongo.MongoServerError && err.code === DUPLICATE_KEY)) throw err;
    }
  }

  async remove(userId: string, stationId: string): Promise<void> {
    if (!mongoose.isValidObjectId(stationId)) return;
    await this.favoriteStationModel.deleteOne({ userId, stationId });
  }
}
