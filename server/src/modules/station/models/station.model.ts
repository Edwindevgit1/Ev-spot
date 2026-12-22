import mongoose, { type Document, Schema, type Types } from "mongoose";

/** The price per kWh, in paise, for a station that has not set one: ₹10. */
export const DEFAULT_TARIFF_PAISE_PER_KWH = 1000;

/** The connector types a station can offer. The same list as the station service's (station-service/). */
export const CONNECTOR_TYPES = ["CCS2", "CCS1", "CHAdeMO", "Type 2", "Type 1", "GB/T", "Tesla"] as const;
export type ConnectorType = (typeof CONNECTOR_TYPES)[number];
/** What an owner can set. "suspended" is set only by an admin block. */
export const OWNER_STATUSES = ["available", "busy", "offline"] as const;
export type OwnerStatus = (typeof OWNER_STATUSES)[number];
export const STATION_STATUSES = [...OWNER_STATUSES, "suspended"] as const;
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

/**
 * This server's copy of a station. The station service (station-service/) owns stations and sends every change here
 * (see StationSyncService); this server only reads them, for the map, booking, walk-ins and the admin dashboard.
 */
export interface IStation extends Document {
  /** Human-friendly ID shown to drivers and owners, e.g. EVS-000001. The station service hands them out. */
  code: string;
  /** The owner account (role "owner") that listed the station. */
  ownerId: Types.ObjectId;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  connectors: IStationConnector[];
  /** What the station charges per kWh, in paise. Missing on stations saved before tariffs existed: they charge the default. */
  tariffPaisePerKwh?: number;
  /** Availability for drivers. "suspended" while an admin has blocked the station. */
  status: StationStatus;
  /** Why an admin blocked the station. Empty when it is not blocked. */
  blockReason: string;
  providerType: ProviderType;
  reviewStatus: ReviewStatus;
  /** The admin's note on the last decision. */
  reviewNote: string;
  reviewedAt?: Date;
  /** Set by an admin. A blocked station is hidden from drivers until it is unblocked. */
  blocked: boolean;
  /** Which version of the station service's record this copy is. */
  syncVersion?: number;
  createdAt: Date;
  updatedAt: Date;
}

/* Collection `ev_stations`. Written by StationSyncService; read by the other modules. */
const stationSchema = new Schema<IStation>(
  {
    code: { type: String },
    ownerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    address: { type: String, required: true, trim: true, maxlength: 200 },
    latitude: { type: Number, required: true, min: -90, max: 90 },
    longitude: { type: Number, required: true, min: -180, max: 180 },
    connectors: {
      type: [new Schema({ type: { type: String, enum: CONNECTOR_TYPES, required: true }, powerKw: { type: Number, min: 0, max: 500 } }, { _id: false })],
      required: true,
      validate: (v: unknown[]) => v.length >= 1 && v.length <= 6,
    },
    tariffPaisePerKwh: { type: Number, min: 0 },
    status: { type: String, enum: STATION_STATUSES, default: "available" },
    blockReason: { type: String, default: "", maxlength: 500 },
    providerType: { type: String, enum: PROVIDER_TYPES, required: true },
    reviewStatus: { type: String, enum: REVIEW_STATUSES, default: "pending", index: true },
    reviewNote: { type: String, default: "", maxlength: 500 },
    reviewedAt: { type: Date },
    blocked: { type: Boolean, default: false, index: true },
    syncVersion: { type: Number },
  },
  { timestamps: true, collection: "ev_stations" },
);
stationSchema.index({ ownerId: 1, createdAt: -1 });

export const Station = mongoose.model<IStation>("Station", stationSchema);

/* Collection `ev_station_tombstones`: stations their owners deleted, so a late, older change cannot bring one back. */
export const StationTombstone = mongoose.model<{ _id: Types.ObjectId; deletedAt: Date }>(
  "StationTombstone",
  new Schema({ _id: { type: Schema.Types.ObjectId, required: true }, deletedAt: { type: Date, required: true } }, { collection: "ev_station_tombstones", versionKey: false }),
);
