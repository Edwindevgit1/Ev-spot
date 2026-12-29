import type { SessionKind } from "../../charging/domain/charging-record";

/** A session the booking service says is in progress on a charger. */
export interface ChargerSession {
  kind: SessionKind;
  id: string;
  userId: string;
  ownerId: string;
  stationName: string;
  chargerLabel: string;
  batteryKwh?: number;
  expectedKwh?: number;
  /** When charging must end because the next slot on this charger is booked (ISO). */
  stopBy?: string;
}

export interface EnergyAnswer {
  outcome: "recorded" | "already_finished" | "refused";
  consumedKwh?: number;
  reason?: string;
}

/** What this service asks of the booking service. Every call throws UPSTREAM_UNAVAILABLE when it does not answer. */
export abstract class BookingClient {
  abstract sessionOnCharger(stationId: string, chargerIndex: number): Promise<ChargerSession | null>;

  abstract reportEnergy(kind: SessionKind, sessionId: string, consumedKwh: number): Promise<EnergyAnswer>;
}
