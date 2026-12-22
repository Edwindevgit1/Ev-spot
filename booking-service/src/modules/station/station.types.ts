/*
 * What this service reads of a station. The station service owns stations; the EV Spot server says which of them can be
 * booked (approved, not blocked, the owner subscribed), so this service asks the server.
 */
import type { Types } from "mongoose";

/** The price per kWh, in paise, for a station that has not set one: ₹10. */
export const DEFAULT_TARIFF_PAISE_PER_KWH = 1000;

/** The connector types a station can offer. The same list as the station service's (station-service/). */
export const CONNECTOR_TYPES = ["CCS2", "CCS1", "CHAdeMO", "Type 2", "Type 1", "GB/T", "Tesla"] as const;
export type ConnectorType = (typeof CONNECTOR_TYPES)[number];
/** What an owner can set. "suspended" is set only by an admin block. */
export type OwnerStatus = "available" | "busy" | "offline";

export interface IStationConnector {
  type: ConnectorType;
  powerKw?: number;
}

export interface IStation {
  _id: Types.ObjectId;
  id: string;
  /** Human-friendly ID shown to drivers and owners, e.g. EVS-000001. */
  code: string;
  ownerId: Types.ObjectId;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  connectors: IStationConnector[];
  tariffPaisePerKwh?: number;
  status: OwnerStatus | "suspended";
  blocked: boolean;
}
