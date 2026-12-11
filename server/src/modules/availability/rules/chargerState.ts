import { chargerCurrent, type ChargerCurrent } from "../../booking/constants/booking.constants.js";
import { chargerIdFor } from "../../booking/services/booking.service.js";
import type { ConnectorType, IStation } from "../../station/models/station.model.js";

/**
 * What EV Spot's own records say about a charger right now. Not physical availability: EV Spot has no charger
 * telemetry, so a charger used outside EV Spot (or a driver who simply has not arrived) is invisible here.
 * - in_use: a walk-in session holds it (accepted or charging), or a booked session on it is in progress.
 * - reserved: a confirmed booking's slot on it is running now. Its driver may be on the way.
 * - free: no session or booking recorded in EV Spot holds it now.
 */
export type RecordedOccupancy = "free" | "in_use" | "reserved";
export type OccupancyReason = "walk_in_session" | "booking_in_progress" | "booking_slot_now";

export interface ChargerState {
  chargerIndex: number;
  chargerId: string;
  connectorType: ConnectorType;
  powerKw?: number;
  current: ChargerCurrent;
  /** Present when a car was given: whether this charger's connector fits it. */
  compatibleWithCar?: boolean;
  recordedOccupancy: RecordedOccupancy;
  occupancyReason?: OccupancyReason;
}

/** One record tying up a charger, from the walk-in or booking module. */
export interface ChargerHold {
  chargerIndex?: number;
  kind: "walk_in" | "booking_ongoing" | "booking_slot";
}

const reasonOf: Record<ChargerHold["kind"], OccupancyReason> = { walk_in: "walk_in_session", booking_ongoing: "booking_in_progress", booking_slot: "booking_slot_now" };

/**
 * Each of a station's chargers with what EV Spot records about it now. A session in progress outranks a reserved slot.
 * The connector rule is the booking module's: a charger fits a car when its connector type is the car's.
 */
export function chargerStates(station: Pick<IStation, "connectors" | "code" | "_id">, holds: ChargerHold[], carConnector?: ConnectorType): ChargerState[] {
  return station.connectors.map((connector, index) => {
    const mine = holds.filter((h) => h.chargerIndex === index);
    const inUse = mine.find((h) => h.kind !== "booking_slot");
    const reserved = mine.find((h) => h.kind === "booking_slot");
    const hold = inUse ?? reserved;
    return {
      chargerIndex: index,
      chargerId: chargerIdFor(station as IStation, index),
      connectorType: connector.type,
      ...(connector.powerKw !== undefined ? { powerKw: connector.powerKw } : {}),
      current: chargerCurrent(connector.type, connector.powerKw),
      ...(carConnector ? { compatibleWithCar: connector.type === carConnector } : {}),
      recordedOccupancy: inUse ? "in_use" : reserved ? "reserved" : "free",
      ...(hold ? { occupancyReason: reasonOf[hold.kind] } : {}),
    };
  });
}
