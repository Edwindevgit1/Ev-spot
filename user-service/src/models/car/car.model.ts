import mongoose, { type Document, type Model, Schema, type Types } from "mongoose";

/** The charging connectors EV Spot knows, the same as the station service's. */
export const CONNECTOR_TYPES = ["CCS2", "CCS1", "CHAdeMO", "Type 2", "Type 1", "GB/T", "Tesla"] as const;
export type ConnectorType = (typeof CONNECTOR_TYPES)[number];

/** A driver can keep this many cars. Keeps the list short and the matching work small. */
export const MAX_CARS_PER_USER = 10;

export interface ICar extends Document {
  /** The driver who saved the car. */
  userId: Types.ObjectId;
  /** The name the driver gives the car, e.g. "Fortuner". */
  nickname: string;
  /** Registration number as the driver typed it, in capitals, e.g. KL-07-AB-1234. */
  registrationNumber?: string;
  /** Usable battery capacity in kWh, e.g. 40.5. */
  batteryKwh?: number;
  /** The charging connector the car uses. Only stations with this connector match it. */
  connectorType: ConnectorType;
  createdAt: Date;
  updatedAt: Date;
}

/* Collection `user_cars`. */
const carSchema = new Schema<ICar>(
  {
    userId: { type: Schema.Types.ObjectId, required: true, index: true },
    nickname: { type: String, required: true, trim: true, maxlength: 40 },
    registrationNumber: { type: String, trim: true, uppercase: true, maxlength: 20 },
    batteryKwh: { type: Number, min: 1, max: 300 },
    connectorType: { type: String, enum: CONNECTOR_TYPES, required: true },
  },
  { timestamps: true, collection: "user_cars" },
);

export const Car: Model<ICar> = (mongoose.models.Car as Model<ICar> | undefined) ?? mongoose.model<ICar>("Car", carSchema);
