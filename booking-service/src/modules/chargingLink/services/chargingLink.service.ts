/*
 * What the charging service (charging-service/) needs from this one. It records what a charger measures; who is on a
 * charger, and what a session costs, stay decided here. The energy it reports goes through the same steps as the station
 * owner entering it by hand, so the price, the payment and the notices are the same.
 */
import type { IStationSource } from "@/interfaces/core/sources";
import type { BookingRepository } from "@/modules/booking/repositories/booking.repository";
import type { OwnerBookingService } from "@/modules/booking/services/ownerBooking.service";
import type { WalkInRepository } from "@/modules/walkin/repositories/walkIn.repository";
import type { OwnerWalkInService } from "@/modules/walkin/services/ownerWalkIn.service";
import { AppError } from "@/shared/errors/AppError";

export type SessionKind = "booking" | "walk_in";

export interface ChargerSession {
  kind: SessionKind;
  id: string;
  userId: string;
  ownerId: string;
  stationId: string;
  chargerIndex: number;
  chargerLabel: string;
  stationName: string;
  batteryKwh?: number;
  /** The energy the session is expected to take, from the battery levels. */
  expectedKwh?: number;
}

export interface EnergyAnswer {
  /**
   * `recorded`: this call finished the session. `already_finished`: it had been finished before, with `consumedKwh`.
   * `refused`: it cannot take this reading, for the reason given; the owner enters the energy by hand.
   */
  outcome: "recorded" | "already_finished" | "refused";
  consumedKwh?: number;
  reason?: string;
}

/** Statuses a session only reaches once its energy has been entered. */
const FINISHED = ["awaiting_payment", "completed", "written_off"];

export class ChargingLinkService {
  constructor(
    private _bookings: BookingRepository,
    private _walkIns: WalkInRepository,
    private _stations: IStationSource,
    private _ownerBookings: OwnerBookingService,
    private _ownerWalkIns: OwnerWalkInService,
  ) {}

  /** The session charging on this charger now, or null when nobody has started one. */
  async sessionOnCharger(stationId: string, chargerIndex: number): Promise<ChargerSession | null> {
    const booking = await this._bookings.findOngoingOnCharger(stationId, chargerIndex);
    const walkIn = await this._walkIns.findChargingOn(stationId, chargerIndex);
    // One charger, one car. Should both say otherwise, the one started last is the car that is plugged in.
    const latest = booking && (!walkIn || Number(booking.startedAt ?? 0) >= Number(walkIn.startedAt ?? 0)) ? booking : null;

    if (latest) {
      // Bookings made before owners were recorded on them: the station says whose it is.
      const ownerId = latest.ownerId?.toString() ?? (await this._stations.findApprovedById(stationId))?.ownerId.toString();
      if (!ownerId) return null;
      return {
        kind: "booking",
        id: latest._id.toString(),
        userId: latest.userId.toString(),
        ownerId,
        stationId,
        chargerIndex,
        chargerLabel: latest.chargerId ?? `Charger ${chargerIndex + 1}`,
        stationName: latest.stationName,
        ...(latest.car?.batteryKwh ? { batteryKwh: latest.car.batteryKwh } : {}),
        expectedKwh: latest.energyKwh,
      };
    }
    if (!walkIn) return null;
    return {
      kind: "walk_in",
      id: walkIn._id.toString(),
      userId: walkIn.userId.toString(),
      ownerId: walkIn.ownerId.toString(),
      stationId,
      chargerIndex,
      chargerLabel: walkIn.chargerId ?? `Charger ${chargerIndex + 1}`,
      stationName: walkIn.stationName,
      batteryKwh: walkIn.carBatteryKwh,
      ...(walkIn.energyKwh !== undefined ? { expectedKwh: walkIn.energyKwh } : {}),
    };
  }

  /** Finishes a session with the energy its charger measured. Safe to repeat: the second call finds it finished. */
  async recordEnergy(kind: SessionKind, id: string, consumedKwh: number): Promise<EnergyAnswer> {
    const session = kind === "booking" ? await this._bookings.findById(id) : await this._walkIns.findById(id);
    if (!session) return { outcome: "refused", reason: "There is no such session." };
    if (FINISHED.includes(session.status)) return this.finished(session.consumedKwh);

    const ownerId = session.ownerId?.toString() ?? (await this._stations.findApprovedById(session.stationId.toString()))?.ownerId.toString();
    if (!ownerId) return { outcome: "refused", reason: "The station of this session is not listed." };
    try {
      const done = kind === "booking" ? await this._ownerBookings.complete(ownerId, id, consumedKwh) : await this._ownerWalkIns.finish(ownerId, id, consumedKwh);
      return { outcome: "recorded", consumedKwh: done.consumedKwh };
    } catch (e) {
      // A fault (of ours, or a service that is away) is passed on, and the charging service tries again.
      if (!(e instanceof AppError) || e.statusCode >= 500) throw e;
      // The owner may have finished it between the read above and now.
      const now = kind === "booking" ? await this._bookings.findById(id) : await this._walkIns.findById(id);
      if (now && FINISHED.includes(now.status)) return this.finished(now.consumedKwh);
      return { outcome: "refused", reason: e.message };
    }
  }

  private finished(consumedKwh: number | undefined): EnergyAnswer {
    return { outcome: "already_finished", ...(consumedKwh !== undefined ? { consumedKwh } : {}) };
  }
}
