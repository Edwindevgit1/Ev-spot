import { HttpStatus, Injectable } from "@nestjs/common";
import { BookingRepository } from "../bookings/infrastructure/persistence/booking.repository";
import { CarClient } from "../clients/car/car.client";
import { type ConnectorType, DEFAULT_TARIFF_PAISE_PER_KWH, type OwnerStatus } from "../clients/station/station";
import { StationClient } from "../clients/station/station.client";
import { ERROR_CODES } from "../constants/error-codes";
import { AVAILABILITY_MESSAGES, CAR_MESSAGES } from "../constants/messages";
import { AppError } from "../utils/app-error";
import { WalkInRepository } from "../walk-ins/infrastructure/persistence/walk-in.repository";
import { type ChargerHold, chargerStates } from "./charger-state";
import type { AvailabilityDto, StationAvailabilityDto } from "./dto/availability.dto";

/**
 * Charger availability for drivers, from EV Spot's own records only. It reports two separate things and never merges
 * them into a promise that a charger is free: the owner's hand-set station status, and the sessions and bookings EV
 * Spot has recorded on each charger right now.
 *
 * Strictly read-only: it never writes, and never runs the booking module's clean-up of stale bookings (which refunds
 * and notifies across the whole network). It does not need to: a stale pending booking is simply not counted.
 */
@Injectable()
export class AvailabilityService {
  constructor(
    private readonly stationClient: StationClient,
    private readonly carClient: CarClient,
    private readonly bookingRepository: BookingRepository,
    private readonly walkInRepository: WalkInRepository,
  ) {}

  async forStations(userId: string, stationIds: string[], carId?: string, now = new Date()): Promise<AvailabilityDto> {
    let carConnector: ConnectorType | undefined;
    if (carId) {
      const car = await this.carClient.findOwned(userId, carId);
      if (!car) throw new AppError(CAR_MESSAGES.NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
      carConnector = car.connectorType;
    }

    const stations = await this.stationClient.findApprovedByIds(stationIds);
    const found = new Set(stations.map((s) => s._id.toString()));
    const ids = stations.map((s) => s._id);

    const [bookings, walkIns] = await Promise.all([this.bookingRepository.activeAtStations(ids, now), this.walkInRepository.occupyingAtStations(ids)]);
    const holdsAt = (stationId: string): ChargerHold[] => [
      ...walkIns.filter((w) => w.stationId.toString() === stationId).map((w) => ({ chargerIndex: w.chargerIndex, kind: "walk_in" as const })),
      ...bookings
        .filter((b) => b.stationId.toString() === stationId)
        .map((b) => ({ chargerIndex: b.chargerIndex, kind: b.status === "ongoing" ? ("booking_ongoing" as const) : ("booking_slot" as const) })),
    ];

    // In the order asked for.
    const byId = new Map(stations.map((s) => [s._id.toString(), s]));
    const result: StationAvailabilityDto[] = stationIds
      .filter((id) => byId.has(id))
      .map((id) => {
        const s = byId.get(id)!;
        const chargers = chargerStates(s, holdsAt(id), carConnector);
        const free = chargers.filter((c) => c.recordedOccupancy === "free");
        return {
          stationId: id,
          ...(s.code ? { stationCode: s.code } : {}),
          name: s.name,
          tariffPaisePerKwh: s.tariffPaisePerKwh ?? DEFAULT_TARIFF_PAISE_PER_KWH,
          // Eligible stations are never "suspended" (the station service leaves those out), so this is the owner's own status.
          ownerReportedStatus: s.status as OwnerStatus,
          chargers,
          summary: {
            chargers: chargers.length,
            recordedFree: free.length,
            ...(carConnector ? { compatible: chargers.filter((c) => c.compatibleWithCar).length, recordedFreeCompatible: free.filter((c) => c.compatibleWithCar).length } : {}),
          },
        };
      });

    return {
      checkedAt: now.toISOString(),
      physicalAvailability: "not_verified",
      notice: AVAILABILITY_MESSAGES.NOTICE,
      stations: result,
      unavailableStationIds: stationIds.filter((id) => !found.has(id)),
    };
  }
}
