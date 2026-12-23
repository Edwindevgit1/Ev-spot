import mongoose, { type Document, type Model, Schema, type Types } from "mongoose";

/** The price per kWh, in paise, for a station that has not set one: ₹10. */
export const DEFAULT_TARIFF_PAISE_PER_KWH = 1000;
/** What an owner can set: ₹1 to ₹100 per kWh. */
export const MIN_TARIFF_PAISE_PER_KWH = 100;
export const MAX_TARIFF_PAISE_PER_KWH = 10000;

/** The connector types a station can offer. The map and the owner form both use this list. */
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
/** The decisions an admin can record. "pending" is never a decision. */
export const REVIEW_DECISIONS = ["approved", "rejected", "needs_correction"] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];

/** One past decision, with the note the owner was sent. Kept in order, so nothing is lost when a later decision is made. */
export interface IReviewEntry {
  decision: ReviewDecision;
  note: string;
  reviewedAt: Date;
}

/** Public station code, e.g. EVS-000001. Numbers come from a counter, so a code is never handed out twice. */
export const STATION_CODE_PREFIX = "EVS";
export const formatStationCode = (n: number): string => `${STATION_CODE_PREFIX}-${String(n).padStart(6, "0")}`;

export interface IStationConnector {
  type: ConnectorType;
  powerKw?: number;
}

export interface IStation extends Document {
  /** Human-friendly ID shown to drivers and owners, e.g. EVS-000001. Unique. */
  code: string;
  /** The owner account (role "owner", in the user service) that listed the station. */
  ownerId: Types.ObjectId;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  connectors: IStationConnector[];
  /** What the station charges per kWh, in paise. */
  tariffPaisePerKwh?: number;
  /** Availability for drivers. "suspended" while an admin has blocked the station. Changing it does not need a new review. */
  status: StationStatus;
  /** The owner's own status, kept while the station is blocked and restored on unblock. */
  statusBeforeBlock?: OwnerStatus;
  /** Why an admin blocked the station. Empty when it is not blocked. The owner sees it. */
  blockReason: string;
  providerType: ProviderType;
  reviewStatus: ReviewStatus;
  /** The admin's note. Required for rejected and needs_correction. Empty when there is none. */
  reviewNote: string;
  reviewedAt?: Date;
  /** Every decision made so far, oldest first. */
  reviewHistory: IReviewEntry[];
  /** Set by an admin. A blocked station is hidden from drivers until it is unblocked. */
  blocked: boolean;
  /**
   * The outbox for what the owner is told. Every change adds 1 to syncVersion in the same update (one document, so it is
   * atomic without a transaction); syncedVersion is the newest version whose notices have been sent, and `noticed` what the
   * owner has been told so far. While the versions differ, the notices are sent again (see StationNotices).
   */
  syncVersion: number;
  syncedVersion: number;
  noticed?: { blocked: boolean; reviewedAt?: Date };
  createdAt: Date;
  updatedAt: Date;
}

/* Collection `stations` in station_db. Only this service's repositories touch it. */
const stationSchema = new Schema<IStation>(
  {
    code: { type: String, required: true, unique: true },
    ownerId: { type: Schema.Types.ObjectId, required: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    address: { type: String, required: true, trim: true, maxlength: 200 },
    latitude: { type: Number, required: true, min: -90, max: 90 },
    longitude: { type: Number, required: true, min: -180, max: 180 },
    connectors: {
      type: [new Schema({ type: { type: String, enum: CONNECTOR_TYPES, required: true }, powerKw: { type: Number, min: 0, max: 500 } }, { _id: false })],
      required: true,
      validate: (v: unknown[]) => v.length >= 1 && v.length <= 6,
    },
    tariffPaisePerKwh: { type: Number, min: MIN_TARIFF_PAISE_PER_KWH, max: MAX_TARIFF_PAISE_PER_KWH },
    status: { type: String, enum: STATION_STATUSES, default: "available" },
    statusBeforeBlock: { type: String, enum: OWNER_STATUSES },
    blockReason: { type: String, default: "", maxlength: 500 },
    providerType: { type: String, enum: PROVIDER_TYPES, required: true },
    reviewStatus: { type: String, enum: REVIEW_STATUSES, default: "pending", index: true },
    reviewNote: { type: String, default: "", maxlength: 500 },
    reviewedAt: { type: Date },
    reviewHistory: {
      type: [
        new Schema(
          { decision: { type: String, enum: REVIEW_DECISIONS, required: true }, note: { type: String, default: "", maxlength: 500 }, reviewedAt: { type: Date, required: true } },
          { _id: false },
        ),
      ],
      default: [],
    },
    blocked: { type: Boolean, default: false },
    syncVersion: { type: Number, required: true, default: 1 },
    syncedVersion: { type: Number, required: true, default: 0 },
    noticed: { type: new Schema({ blocked: { type: Boolean, required: true }, reviewedAt: { type: Date } }, { _id: false }) },
  },
  { timestamps: true, collection: "stations" },
);
stationSchema.index({ ownerId: 1, createdAt: -1 });
// The outbox relay looks for stations with notices still to send.
stationSchema.index({ syncVersion: 1, syncedVersion: 1 });

/** Reused when Next.js loads this file again (development reloads, separate route bundles). */
export const Station: Model<IStation> = (mongoose.models.Station as Model<IStation> | undefined) ?? mongoose.model<IStation>("Station", stationSchema);

/* Collection `counters`. One document per counter; `station` holds the last station number handed out. */
export interface IStationCounter {
  _id: string;
  seq: number;
}
const counterSchema = new Schema<IStationCounter>({ _id: { type: String, required: true }, seq: { type: Number, default: 0 } }, { collection: "counters", versionKey: false });
export const StationCounter: Model<IStationCounter> = (mongoose.models.StationCounter as Model<IStationCounter> | undefined) ?? mongoose.model<IStationCounter>("StationCounter", counterSchema);
