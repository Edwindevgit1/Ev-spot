import mongoose, { type Document, type Model, Schema, type Types } from "mongoose";

export interface IFavoriteStation extends Document {
  /** The driver who saved the station (an account in the user service). */
  userId: Types.ObjectId;
  /** The approved charging station they saved. */
  stationId: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

/* Collection `user_favorite_stations`. One row per driver and station. */
const favoriteStationSchema = new Schema<IFavoriteStation>(
  {
    userId: { type: Schema.Types.ObjectId, required: true },
    stationId: { type: Schema.Types.ObjectId, required: true },
  },
  { timestamps: true, collection: "user_favorite_stations" },
);

// Saving the same station twice is a no-op, enforced by the database as well as the service.
favoriteStationSchema.index({ userId: 1, stationId: 1 }, { unique: true });

export const FavoriteStation: Model<IFavoriteStation> =
  (mongoose.models.FavoriteStation as Model<IFavoriteStation> | undefined) ?? mongoose.model<IFavoriteStation>("FavoriteStation", favoriteStationSchema);
