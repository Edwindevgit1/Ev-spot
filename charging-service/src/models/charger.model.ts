import mongoose, { Schema, type Types } from "mongoose";

/** A physical charger that may report: which place at which station it is, and the hash of its key. */
export interface ICharger {
  _id: Types.ObjectId;
  stationId: Types.ObjectId;
  /** The position in the station's connector list, the number bookings use. */
  chargerIndex: number;
  /** SHA-256 of the key. The key itself is shown once, when it is made, and never stored. */
  keyHash: string;
  createdAt: Date;
  updatedAt: Date;
}

const chargerSchema = new Schema<ICharger>(
  {
    stationId: { type: Schema.Types.ObjectId, required: true },
    chargerIndex: { type: Number, required: true, min: 0, max: 99 },
    keyHash: { type: String, required: true },
  },
  { timestamps: true },
);
chargerSchema.index({ stationId: 1, chargerIndex: 1 }, { unique: true });
chargerSchema.index({ keyHash: 1 }, { unique: true });

export const Charger = (mongoose.models.Charger as mongoose.Model<ICharger> | undefined) ?? mongoose.model<ICharger>("Charger", chargerSchema);
