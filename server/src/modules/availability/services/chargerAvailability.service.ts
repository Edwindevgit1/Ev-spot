import { Types } from "mongoose";
import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { AVAILABILITY_MESSAGES, CAR_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import type { BookingStatus } from "../../booking/models/booking.model.js";
import type { ConnectorType, IStation, OwnerStatus } from "../../station/models/station.model.js";
import { DEFAULT_TARIFF_PAISE_PER_KWH } from "../../station/models/station.model.js";
import type { IAvailabilityResponseDTO, IStationAvailabilityDTO } from "../dtos/availability.dto.js";
import { type ChargerHold, chargerStates } from "../rules/chargerState.js";

/** What this service reads, each from the module that owns it. Supplied by the composition root. */
export interface AvailabilitySources {
  /** Station module: the stations a driver can use right now (approved, unblocked, not suspended, owner unblocked and subscribed). */
  findStations(ids: string[]): Promise<IStation[]>;
  /** Car module: the driver's own car. */
  findCar(userId: string, carId: string): Promise<{ connectorType: ConnectorType } | null>;
  /** Booking module: bookings tying up a charger now. */
  activeBookings(stationIds: Types.ObjectId[], now: Date): Promise<{ stationId: Types.ObjectId; chargerIndex?: number; status: BookingStatus }[]>;
  /** Walk-in module: walk-ins holding a charger. */
  occupyingWalkIns(stationIds: Types.ObjectId[]): Promise<{ stationId: Types.ObjectId; chargerIndex?: number }[]>;
}

/**
 * Charger availability for drivers, from EV Spot's own records only. It reports two separate things and never merges
 * them into a promise that a charger is free: the owner's hand-set station status, and the sessions and bookings EV
 * Spot has recorded on each charger right now.
 *
 * Strictly read-only: it never writes, and never runs the booking module's clean-up of stale bookings (which refunds
 * and notifies across the whole network). It does not need to: a stale pending booking is simply not counted.
 */
export class ChargerAvailabilityService {
  constructor(private _src: AvailabilitySources) {}

  async forStations(userId: string, stationIds: string[], carId?: string, now = new Date()): Promise<IAvailabilityResponseDTO> {
    let carConnector: ConnectorType | undefined;
    if (carId) {
      const car = await this._src.findCar(userId, carId);
      if (!car) throw new AppError(CAR_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
      carConnector = car.connectorType;
    }

    const stations = await this._src.findStations(stationIds);
    const found = new Set(stations.map((s) => s._id.toString()));
    const ids = stations.map((s) => s._id as Types.ObjectId);

    const [bookings, walkIns] = await Promise.all([this._src.activeBookings(ids, now), this._src.occupyingWalkIns(ids)]);
    const holdsAt = (stationId: string): ChargerHold[] => [
      ...walkIns.filter((w) => w.stationId.toString() === stationId).map((w) => ({ chargerIndex: w.chargerIndex, kind: "walk_in" as const })),
      ...bookings
        .filter((b) => b.stationId.toString() === stationId)
        .map((b) => ({ chargerIndex: b.chargerIndex, kind: b.status === "ongoing" ? ("booking_ongoing" as const) : ("booking_slot" as const) })),
    ];

    // In the order asked for.
    const byId = new Map(stations.map((s) => [s._id.toString(), s]));
    const result: IStationAvailabilityDTO[] = stationIds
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
          // Eligible stations are never "suspended" (findStations leaves those out), so this is the owner's own status.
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
