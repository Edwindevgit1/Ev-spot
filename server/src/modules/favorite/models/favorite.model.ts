import mongoose, { type Document, Schema, type Types } from "mongoose";

export interface IFavoriteStation extends Document {
  /** The driver who saved the station. */
  userId: Types.ObjectId;
  /** The approved charging station they saved. */
  stationId: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

/* Collection `user_favorite_stations`. Owned by the favorite module. One row per driver and station. */
const favoriteStationSchema = new Schema<IFavoriteStation>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    stationId: { type: Schema.Types.ObjectId, ref: "Station", required: true },
  },
  { timestamps: true, collection: "user_favorite_stations" },
);

// Saving the same station twice is a no-op, enforced by the database as well as the service.
favoriteStationSchema.index({ userId: 1, stationId: 1 }, { unique: true });

export const FavoriteStation = mongoose.model<IFavoriteStation>("FavoriteStation", favoriteStationSchema);
