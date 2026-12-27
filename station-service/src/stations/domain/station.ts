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

/** The details an admin has to approve. Availability and the price are not among them. */
export const REVIEWED_FIELDS = ["name", "address", "latitude", "longitude", "connectors", "providerType"] as const;
export type ReviewedDetails = Pick<Station, (typeof REVIEWED_FIELDS)[number]>;

/** An edit to an approved station, waiting for an admin. Until it is approved, the station stays as it was. */
export type PendingChange = Partial<ReviewedDetails> & { submittedAt: Date };

/** What an admin can do with a pending change. */
export const CHANGE_DECISIONS = ["approved", "rejected"] as const;
export type ChangeDecisionKind = (typeof CHANGE_DECISIONS)[number];

/** The latest answer to a pending change. */
export interface ChangeDecision {
  decision: ChangeDecisionKind;
  note: string;
  decidedAt: Date;
}

/** One past decision, with the note the owner was sent. Kept in order, so nothing is lost when a later decision is made. */
export interface ReviewEntry {
  decision: ReviewDecision;
  note: string;
  reviewedAt: Date;
  /** Set when the decision was about a change to an approved station. */
  change?: boolean;
}

/** Public station code, e.g. EVS-000001. Numbers come from a counter, so a code is never handed out twice. */
export const STATION_CODE_PREFIX = "EVS";
export const formatStationCode = (n: number): string => `${STATION_CODE_PREFIX}-${String(n).padStart(6, "0")}`;

export interface StationConnector {
  type: ConnectorType;
  powerKw?: number;
}

/** One charging station. */
export class Station {
  id: string;
  /** Human-friendly ID shown to drivers and owners, e.g. EVS-000001. Unique. */
  code: string;
  /** The owner account (role "owner", in the user service) that listed the station. */
  ownerId: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  connectors: StationConnector[];
  /** What the station charges per kWh, in paise. */
  tariffPaisePerKwh?: number;
  /** Availability for drivers. "suspended" while an admin has blocked the station. Changing it does not need a new review. */
  status: StationStatus;
  /** The owner's own status, kept while the station is blocked and restored on unblock. */
  statusBeforeBlock?: OwnerStatus | null;
  /** Why an admin blocked the station. Empty when it is not blocked. The owner sees it. */
  blockReason: string;
  providerType: ProviderType;
  reviewStatus: ReviewStatus;
  /** The admin's note. Required for rejected and needs_correction. Empty when there is none. */
  reviewNote: string;
  reviewedAt?: Date;
  /** Every decision made so far, oldest first. */
  reviewHistory: ReviewEntry[];
  pendingChange?: PendingChange;
  changeDecision?: ChangeDecision;
  /** Set by an admin. A blocked station is hidden from drivers until it is unblocked. */
  blocked: boolean;
  /**
   * The outbox for what the owner is told. Every change adds 1 to syncVersion in the same update (one document, so it is
   * atomic without a transaction); syncedVersion is the newest version whose notices have been sent, and `noticed` what the
   * owner has been told so far. While the versions differ, the notices are sent again (see StationNoticesService).
   */
  syncVersion: number;
  syncedVersion: number;
  noticed?: { blocked: boolean; reviewedAt?: Date; changeDecidedAt?: Date };
  createdAt: Date;
  updatedAt: Date;
}
