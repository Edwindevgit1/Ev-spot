import { Injectable } from "@nestjs/common";
import { BookingRepository } from "../bookings/infrastructure/persistence/booking.repository";
import { BookingsService } from "../bookings/bookings.service";
import { OwnerBookingsService } from "../bookings/owner-bookings.service";
import { StationClient } from "../clients/station/station.client";
import type { SessionKind } from "../energy-payments/domain/payable-session";
import { AppError } from "../utils/app-error";
import { WalkInRepository } from "../walk-ins/infrastructure/persistence/walk-in.repository";
import { OwnerWalkInsService } from "../walk-ins/owner-walk-ins.service";
import type { ChargerSessionDto, EnergyAnswerDto } from "./dto/charging-link.dto";

/** Statuses a session only reaches once its energy has been entered. */
const FINISHED = ["awaiting_payment", "completed", "written_off"];

/**
 * What the charging service (charging-service/) needs from this one. It records what a charger measures; who is on a
 * charger, and what a session costs, stay decided here. The energy it reports goes through the same steps as the station
 * owner entering it by hand, so the price, the payment and the notices are the same.
 */
@Injectable()
export class ChargingLinkService {
  constructor(
    private readonly bookingRepository: BookingRepository,
    private readonly walkInRepository: WalkInRepository,
    private readonly stationClient: StationClient,
    private readonly ownerBookingsService: OwnerBookingsService,
    private readonly ownerWalkInsService: OwnerWalkInsService,
    private readonly bookingsService: BookingsService,
  ) {}

  /** The session charging on this charger now, or null when nobody has started one. */
  async sessionOnCharger(stationId: string, chargerIndex: number): Promise<ChargerSessionDto | null> {
    const booking = await this.bookingRepository.findOngoingOnCharger(stationId, chargerIndex);
    const walkIn = await this.walkInRepository.findChargingOn(stationId, chargerIndex);
    // One charger, one car. Should both say otherwise, the one started last is the car that is plugged in.
    const latest = booking && (!walkIn || Number(booking.startedAt ?? 0) >= Number(walkIn.startedAt ?? 0)) ? booking : null;

    if (latest) {
      // Bookings made before owners were recorded on them: the station says whose it is.
      const ownerId = latest.ownerId?.toString() ?? (await this.stationClient.findApprovedById(stationId))?.ownerId.toString();
      if (!ownerId) return null;
      const stopBy = await this.bookingsService.stopBy(latest);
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
        ...(stopBy ? { stopBy: stopBy.toISOString() } : {}),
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
  async recordEnergy(kind: SessionKind, id: string, consumedKwh: number): Promise<EnergyAnswerDto> {
    const session = kind === "booking" ? await this.bookingRepository.findById(id) : await this.walkInRepository.findById(id);
    if (!session) return { outcome: "refused", reason: "There is no such session." };
    if (FINISHED.includes(session.status)) return this.finished(session.consumedKwh);

    const ownerId = session.ownerId?.toString() ?? (await this.stationClient.findApprovedById(session.stationId.toString()))?.ownerId.toString();
    if (!ownerId) return { outcome: "refused", reason: "The station of this session is not listed." };
    try {
      const done = kind === "booking" ? await this.ownerBookingsService.complete(ownerId, id, consumedKwh) : await this.ownerWalkInsService.finish(ownerId, id, consumedKwh);
      return { outcome: "recorded", consumedKwh: done.consumedKwh };
    } catch (e) {
      // A fault (of ours, or a service that is away) is passed on, and the charging service tries again.
      if (!(e instanceof AppError) || e.statusCode >= 500) throw e;
      // The owner may have finished it between the read above and now.
      const now = kind === "booking" ? await this.bookingRepository.findById(id) : await this.walkInRepository.findById(id);
      if (now && FINISHED.includes(now.status)) return this.finished(now.consumedKwh);
      return { outcome: "refused", reason: e.message };
    }
  }

  private finished(consumedKwh: number | undefined): EnergyAnswerDto {
    return { outcome: "already_finished", ...(consumedKwh !== undefined ? { consumedKwh } : {}) };
  }
}
