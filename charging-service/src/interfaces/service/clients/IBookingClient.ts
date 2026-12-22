import type { SessionKind } from "@/models/chargingRecord.model";

/** A session the booking service says is in progress on a charger. */
export interface IChargerSession {
  kind: SessionKind;
  id: string;
  userId: string;
  ownerId: string;
  stationName: string;
  chargerLabel: string;
  batteryKwh?: number;
  expectedKwh?: number;
}

export interface IEnergyAnswer {
  outcome: "recorded" | "already_finished" | "refused";
  consumedKwh?: number;
  reason?: string;
}

export interface IBookingClient {
  sessionOnCharger(stationId: string, chargerIndex: number): Promise<IChargerSession | null>;
  reportEnergy(kind: SessionKind, sessionId: string, consumedKwh: number): Promise<IEnergyAnswer>;
}
