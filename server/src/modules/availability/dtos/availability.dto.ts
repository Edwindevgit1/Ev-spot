import type { OwnerStatus } from "../../station/models/station.model.js";
import type { ChargerState } from "../rules/chargerState.js";

export interface IStationAvailabilityDTO {
  stationId: string;
  stationCode?: string;
  name: string;
  tariffPaisePerKwh: number;
  /** Set by hand by the station owner. Not checked against anything. */
  ownerReportedStatus: OwnerStatus;
  chargers: ChargerState[];
  summary: {
    chargers: number;
    recordedFree: number;
    /** Present when a car was given. */
    compatible?: number;
    recordedFreeCompatible?: number;
  };
}

/** GET /map/stations/availability */
export interface IAvailabilityResponseDTO {
  checkedAt: string;
  /** Always "not_verified": EV Spot has no live charger telemetry. */
  physicalAvailability: "not_verified";
  notice: string;
  stations: IStationAvailabilityDTO[];
  /** Ids asked for that are not a station a driver can use right now (missing, not approved, blocked or suspended). */
  unavailableStationIds: string[];
}
