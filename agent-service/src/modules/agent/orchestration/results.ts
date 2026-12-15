import type { ToolError } from "../tools/types.js";

/** One tool call that ran this turn: which tool, the internal arguments, and its result (data or a structured error). */
export interface ExecutedTool {
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  data?: unknown;
  error?: ToolError;
  /** Display names of the stations the call referred to, from the conversation's references. */
  stationNames: Record<string, string>;
  /** A station search whose list replaced a different list shown earlier in the conversation (the reply says so). */
  replacedEarlierList?: boolean;
}

/* The shapes the tools return (see tools/*.ts). Read loosely here: the tools already validated what the server sent. */
export interface StationRow {
  rank?: number;
  stationId: string;
  stationCode?: string;
  name: string;
  address?: string;
  latitude?: number;
  longitude?: number;
  straightLineKm?: number;
  tariffPaisePerKwh?: number;
  maxCompatiblePowerKw?: number;
  compatibleChargers?: number;
  recordedFreeCompatibleChargers?: number;
  ownerReportedStatus?: "available" | "busy" | "offline";
  likelyAvailable?: boolean;
  drivingRoute?: { distanceKm: number; durationMinutes: number } | null;
  comparable?: boolean;
  note?: string;
}
export interface FindData {
  vehicle?: { nickname: string; connectorType: string };
  /** Stations left out because their owner declined a booking the driver made here. Named, so the reply can say so. */
  declined?: { stationId: string; name: string }[];
  /** Compatible stations farther than the default radius, not shown and not availability-checked: named, with their straight-line distance. */
  beyondRadius?: { capKm: number; stations: { name: string; distanceKm: number }[] } | null;
  basis?: { sortBy: "nearest" | "cheapest" | "fastest"; onlyLikelyAvailable: boolean; maxDistanceKm: number | null; minPowerKw: number | null };
  considered: number;
  stations: StationRow[];
  unmet: {
    reasons: string[];
    details: (
      | { kind: "max_distance"; requestedKm: number; nearestKm: number }
      | { kind: "min_power"; requestedKw: number; fastestKw: number | null }
      | { kind: "likely_available" | "combination" | "none_compatible" }
    )[];
    alternatives: StationRow[];
  } | null;
  searchScope: { networkWide: boolean; truncated: boolean; note: string; stationsSearched?: number; searchedRadiusKm?: number | null };
  availability?: { notice: string; checkedAt: string };
}
export interface ChargerRow {
  chargerIndex: number;
  chargerId: string;
  connectorType: string;
  powerKw?: number;
  current: string;
  compatibleWithCar?: boolean;
  recordedOccupancy: "free" | "in_use" | "reserved";
  occupancyReason?: "walk_in_session" | "booking_in_progress" | "booking_slot_now";
}
export interface AvailabilityData {
  checkedAt: string;
  notice: string;
  stations: { stationId: string; name: string; tariffPaisePerKwh: number; ownerReportedStatus: string; chargers: ChargerRow[] }[];
  unavailableStationIds: string[];
}
export interface SlotsData {
  stationId: string;
  date: string;
  timeZone: string;
  /** Set when only the slots of the time of day asked for are listed: how that window reads. */
  timeFilter?: string;
  chargers: { chargerIndex: number; chargerId: string; connectorType: string; powerKw?: number; slots: { startsAt: string; endsAt: string }[]; excluded: Record<string, number> }[];
}
export interface CompareData {
  stations: StationRow[];
  best: { nearest: string | null; cheapest: string | null; fastest: string | null; nearestLikelyAvailable: string | null };
  bestScope: string;
  nearbyLimit?: number;
  availability?: { notice: string };
}
export interface VehicleData {
  vehicle: { id: string; nickname: string; registrationNumber?: string; connectorType: string; batteryKwh?: number };
  notRecordedByEvSpot: string[];
}

export type { SessionStatusData, SessionStatusRow } from "./sessionStatusReader.js";
