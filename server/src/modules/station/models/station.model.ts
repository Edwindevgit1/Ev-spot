import mongoose, { type Document, Schema, type Types } from "mongoose";

/** The connector types a station can offer. The map and the owner form both use this list. */
export const CONNECTOR_TYPES = ["CCS2", "CCS1", "CHAdeMO", "Type 2", "Type 1", "GB/T", "Tesla"] as const;
export type ConnectorType = (typeof CONNECTOR_TYPES)[number];
export const STATION_STATUSES = ["available", "busy", "offline"] as const;
export type StationStatus = (typeof STATION_STATUSES)[number];
/** Who is listing the station. A house owner lists one charger at home; a station owner runs a commercial site. */
export const PROVIDER_TYPES = ["house_owner", "station_owner"] as const;
export type ProviderType = (typeof PROVIDER_TYPES)[number];
/** The admin's decision on a station profile. New and edited stations wait in "pending". */
export const REVIEW_STATUSES = ["pending", "approved", "rejected", "needs_correction"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export interface IStationConnector {
  type: ConnectorType;
  powerKw?: number;
}

export interface IStation extends Document {
  /** The owner account (role "owner") that listed the station. */
  ownerId: Types.ObjectId;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  connectors: IStationConnector[];
  /** Availability for drivers (available / busy / offline). Changing it does not need a new review. */
  status: StationStatus;
  providerType: ProviderType;
  reviewStatus: ReviewStatus;
  /** The admin's note. Required for rejected and needs_correction. Empty when there is none. */
  reviewNote: string;
  reviewedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

/* Collection `ev_stations`. Owned by the station module. */
const stationSchema = new Schema<IStation>(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    address: { type: String, required: true, trim: true, maxlength: 200 },
    latitude: { type: Number, required: true, min: -90, max: 90 },
    longitude: { type: Number, required: true, min: -180, max: 180 },
    connectors: {
      type: [
        new Schema(
          {
            type: { type: String, enum: CONNECTOR_TYPES, required: true },
            powerKw: { type: Number, min: 0, max: 500 },
          },
          { _id: false },
        ),
      ],
      required: true,
      validate: (v: unknown[]) => v.length >= 1 && v.length <= 6,
    },
    status: { type: String, enum: STATION_STATUSES, default: "available" },
    providerType: { type: String, enum: PROVIDER_TYPES, required: true },
    reviewStatus: { type: String, enum: REVIEW_STATUSES, default: "pending", index: true },
    reviewNote: { type: String, default: "", maxlength: 500 },
    reviewedAt: { type: Date },
  },
  { timestamps: true, collection: "ev_stations" },
);
stationSchema.index({ ownerId: 1, createdAt: -1 });

export const Station = mongoose.model<IStation>("Station", stationSchema);
