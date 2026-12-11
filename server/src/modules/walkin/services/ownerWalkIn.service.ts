import type { Types } from "mongoose";
import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { BOOKING_MESSAGES, SUBSCRIPTION_MESSAGES, WALKIN_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import type { BookingRepository } from "../../booking/repositories/booking.repository.js";
import { chargerIdFor, energyFromSoc, type Notify } from "../../booking/services/booking.service.js";
import { chargerCurrent } from "../../booking/constants/booking.constants.js";
import type { IStation } from "../../station/models/station.model.js";
import type { StationRepository } from "../../station/repositories/station.repository.js";
import type { IWalkIn } from "../models/walkIn.model.js";
import type { WalkInRepository } from "../repositories/walkIn.repository.js";

const conflict = (message: string) => new AppError(message, StatusCode.CONFLICT, ERROR_CODES.VALIDATION);

/** A duplicate on a charger: another walk-in already holds it. */
const isChargerDuplicate = (e: unknown): boolean => (e as { code?: number }).code === 11000;

export interface OwnerWalkInList {
  walkIns: IWalkIn[];
  stations: IStation[];
}

/** The station owner's side of a walk-in: check the charger, accept or decline, enter the battery levels, then the energy. */
export class OwnerWalkInService {
  constructor(
    private _walkIns: WalkInRepository,
    private _stations: StationRepository,
    private _bookings: BookingRepository,
    private _notify: Notify,
    /** Starting a session needs a live subscription, as starting a booking does. */
    private _hasLiveSubscription: (ownerId: string) => Promise<boolean>,
  ) {}

  private async assertLiveSubscription(ownerId: string): Promise<void> {
    if (!(await this._hasLiveSubscription(ownerId))) throw new AppError(SUBSCRIPTION_MESSAGES.REQUIRED, StatusCode.FORBIDDEN, ERROR_CODES.SUBSCRIPTION_REQUIRED);
  }

  /** One walk-in at one of the owner's stations, with that station. */
  private async load(ownerId: string, id: string): Promise<{ walkIn: IWalkIn; station: IStation }> {
    const stations = await this._stations.findByOwner(ownerId);
    const ids = stations.map((s) => s._id as Types.ObjectId);
    const walkIn = ids.length ? await this._walkIns.findForStations(id, ids) : null;
    if (!walkIn) throw new AppError(WALKIN_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    const station = stations.find((s) => s._id.equals(walkIn.stationId))!;
    return { walkIn, station };
  }

  /** One walk-in at one of the owner's stations, with the station, the driver's account and the chargers. */
  async get(ownerId: string, id: string): Promise<{ walkIn: IWalkIn; station: IStation }> {
    return await this.load(ownerId, id);
  }

  async list(ownerId: string): Promise<OwnerWalkInList> {
    const stations = await this._stations.findByOwner(ownerId);
    const walkIns = await this._walkIns.listForStations(stations.map((s) => s._id as Types.ObjectId));
    return { walkIns, stations };
  }

  /** Reserves a charger for the driver. The charger must fit the car and must not be busy. */
  async accept(ownerId: string, id: string, chargerIndex: number): Promise<IWalkIn> {
    await this.assertLiveSubscription(ownerId);
    const { walkIn, station } = await this.load(ownerId, id);
    if (walkIn.status !== "requested") throw conflict(WALKIN_MESSAGES.NOT_REQUESTED);
    const connector = station.connectors[chargerIndex];
    if (!connector) throw new AppError(WALKIN_MESSAGES.CHARGER_INVALID, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    if (connector.type !== walkIn.carConnectorType) throw new AppError(BOOKING_MESSAGES.CONNECTOR_MISMATCH, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    if (await this._bookings.hasOngoingOnCharger(station._id, chargerIndex, walkIn._id)) throw conflict(WALKIN_MESSAGES.CHARGER_BUSY);

    let updated: IWalkIn | null;
    try {
      updated = await this._walkIns.transition(walkIn._id, ["requested"], {
        status: "accepted",
        occupiesCharger: true,
        chargerIndex,
        chargerId: chargerIdFor(station, chargerIndex),
        chargerConnector: connector.type,
        chargerType: chargerCurrent(connector.type, connector.powerKw),
        ...(connector.powerKw !== undefined ? { chargerPowerKw: connector.powerKw } : {}),
        acceptedAt: new Date(),
      });
    } catch (e) {
      if (isChargerDuplicate(e)) throw conflict(WALKIN_MESSAGES.CHARGER_IN_USE);
      throw e;
    }
    if (!updated) throw conflict(WALKIN_MESSAGES.NOT_REQUESTED);
    await this._notify(updated.userId.toString(), "Charger reserved", `${station.name} reserved ${updated.chargerId} for you. Charging starts once the station sets your battery levels.`);
    return updated;
  }

  /** The station has no charger for this driver. A reason is required. */
  async reject(ownerId: string, id: string, reason: string): Promise<IWalkIn> {
    const { walkIn } = await this.load(ownerId, id);
    const updated = await this._walkIns.transition(walkIn._id, ["requested"], { status: "rejected", active: false, statusNote: reason, rejectedAt: new Date() });
    if (!updated) throw conflict(WALKIN_MESSAGES.NOT_REQUESTED);
    await this._notify(updated.userId.toString(), "Walk-in declined", `${updated.stationName} has no charger for you right now: ${reason}`);
    return updated;
  }

  /**
   * The station withdraws a reserved charger before charging starts. Nothing is charged, so nothing is refunded.
   * A request not yet accepted is declined instead (reject).
   */
  async cancelReservation(ownerId: string, id: string, reason: string): Promise<IWalkIn> {
    const { walkIn } = await this.load(ownerId, id);
    const updated = await this._walkIns.transition(walkIn._id, ["accepted"], {
      status: "cancelled",
      active: false,
      occupiesCharger: false,
      statusNote: `Cancelled by the station: ${reason}`,
      cancelledAt: new Date(),
    });
    if (!updated) throw conflict(WALKIN_MESSAGES.NOT_ACCEPTED);
    await this._notify(updated.userId.toString(), "Reservation cancelled", `${updated.stationName} cancelled the charger it reserved for you: ${reason}`);
    return updated;
  }

  /** Charging starts with the battery levels: the energy is worked out from the car's battery size. */
  async start(ownerId: string, id: string, soc: { current: number; target: number }): Promise<IWalkIn> {
    await this.assertLiveSubscription(ownerId);
    const { walkIn } = await this.load(ownerId, id);
    if (walkIn.status !== "accepted") throw conflict(WALKIN_MESSAGES.NOT_ACCEPTED);
    const valid = Number.isFinite(soc.current) && Number.isFinite(soc.target) && soc.current >= 0 && soc.current < soc.target && soc.target <= 100;
    if (!valid) throw new AppError(WALKIN_MESSAGES.SOC_INVALID, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    const updated = await this._walkIns.transition(walkIn._id, ["accepted"], {
      status: "charging",
      socCurrent: soc.current,
      socTarget: soc.target,
      energyKwh: energyFromSoc(walkIn.carBatteryKwh, soc.current, soc.target),
      startedAt: new Date(),
    });
    if (!updated) throw conflict(WALKIN_MESSAGES.NOT_ACCEPTED);
    await this._notify(updated.userId.toString(), "Charging started", `Charging has started at ${updated.chargerId}. The exact cost shows when the station finishes.`);
    return updated;
  }

  /** Charging is done: the energy delivered sets the exact price, at the tariff the driver asked at. The driver then pays. */
  async finish(ownerId: string, id: string, consumedKwh: number): Promise<IWalkIn> {
    const { walkIn } = await this.load(ownerId, id);
    if (walkIn.status !== "charging") throw conflict(WALKIN_MESSAGES.NOT_CHARGING);
    const consumed = Math.round(consumedKwh * 100) / 100;
    // The same cap as a booking (OwnerBookingService.complete): the energy delivered cannot be more than the car's battery
    // holds, compared as the owner entered it, before rounding. A walk-in also needs some energy (more than 0 once rounded).
    if (!(Number.isFinite(consumedKwh) && consumed > 0 && consumedKwh <= walkIn.carBatteryKwh)) throw new AppError(WALKIN_MESSAGES.CONSUMED_INVALID, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    const consumedPaise = Math.round(consumed * walkIn.tariffPaisePerKwh);
    const updated = await this._walkIns.transition(walkIn._id, ["charging"], {
      status: "awaiting_payment",
      occupiesCharger: false,
      consumedKwh: consumed,
      consumedPaise,
      finishedAt: new Date(),
    });
    if (!updated) throw conflict(WALKIN_MESSAGES.NOT_CHARGING);
    await this._notify(updated.userId.toString(), "Charging finished", `${consumed} kWh at ${updated.chargerId}: ₹${(consumedPaise / 100).toFixed(2)}. Pay from your wallet to complete the session.`);
    return updated;
  }
}
