import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { Schema as MongooseSchema, type Types } from "mongoose";

@Schema({ collection: "user_favorite_stations", timestamps: true })
export class FavoriteStationSchemaClass {
  _id: Types.ObjectId;

  /** The driver who saved the station (an account in the user service). */
  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  userId: Types.ObjectId;

  /** The approved charging station they saved. */
  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  stationId: Types.ObjectId;

  createdAt: Date;
  updatedAt: Date;
}

export const FavoriteStationSchema = SchemaFactory.createForClass(FavoriteStationSchemaClass);

// Saving the same station twice is a no-op, enforced by the database as well as the service.
FavoriteStationSchema.index({ userId: 1, stationId: 1 }, { unique: true });
