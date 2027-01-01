import { HttpStatus, Injectable } from "@nestjs/common";
import { chargerCurrent, MIN_WALK_IN_GAP_MINUTES } from "../bookings/booking.constants";
import { chargerIdFor, energyFromSoc } from "../bookings/charging-estimate";
import { istText } from "../bookings/booking-slots";
import { BookingRepository } from "../bookings/infrastructure/persistence/booking.repository";
import type { IStation } from "../clients/station/station";
import { StationClient } from "../clients/station/station.client";
import { SubscriptionClient } from "../clients/subscription/subscription.client";
import { ERROR_CODES } from "../constants/error-codes";
import { BOOKING_MESSAGES, SUBSCRIPTION_MESSAGES, WALKIN_MESSAGES } from "../constants/messages";
import { NotificationsService } from "../notifications/notifications.service";
import { AppError } from "../utils/app-error";
import type { IWalkIn } from "./domain/walk-in";
import { queuePositions } from "./domain/walk-in-queue";
import { WalkInRepository } from "./infrastructure/persistence/walk-in.repository";

const conflict = (message: string) => new AppError(message, HttpStatus.CONFLICT, ERROR_CODES.VALIDATION);

/** A duplicate on a charger: another walk-in already holds it. */
const isChargerDuplicate = (e: unknown): boolean => (e as { code?: number }).code === 11000;

export interface OwnerWalkInList {
  walkIns: IWalkIn[];
  stations: IStation[];
}

/** The station owner's side of a walk-in: check the charger, accept or decline, enter the battery levels, then the energy. */
@Injectable()
export class OwnerWalkInsService {
  constructor(
    private readonly walkInRepository: WalkInRepository,
    private readonly stationClient: StationClient,
    private readonly bookingRepository: BookingRepository,
    private readonly notificationsService: NotificationsService,
    private readonly subscriptionClient: SubscriptionClient,
  ) {}

  /** Starting a session needs a live subscription, as starting a booking does. */
  private async assertLiveSubscription(ownerId: string): Promise<void> {
    if (!(await this.subscriptionClient.ownerSubscribed(ownerId))) throw new AppError(SUBSCRIPTION_MESSAGES.REQUIRED, HttpStatus.FORBIDDEN, ERROR_CODES.SUBSCRIPTION_REQUIRED);
  }

  /** One walk-in at one of the owner's stations, with that station. */
  private async load(ownerId: string, id: string): Promise<{ walkIn: IWalkIn; station: IStation }> {
    const stations = await this.stationClient.findByOwner(ownerId);
    const ids = stations.map((s) => s._id);
    const walkIn = ids.length ? await this.walkInRepository.findForStations(id, ids) : null;
    if (!walkIn) throw new AppError(WALKIN_MESSAGES.NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    const station = stations.find((s) => s._id.equals(walkIn.stationId))!;
    return { walkIn, station };
  }

  /** Puts each waiting request's place in line on it. */
  private async placeInLine(walkIns: IWalkIn[]): Promise<void> {
    const waiting = walkIns.filter((w) => w.status === "requested");
    if (waiting.length === 0) return;
    const positions = queuePositions(await this.walkInRepository.findRequestedAtStations(waiting.map((w) => w.stationId)));
    for (const w of waiting) w.queuePosition = positions.get(w._id.toString());
  }

  /** One walk-in at one of the owner's stations, with the station, the driver's account and the chargers. */
  async get(ownerId: string, id: string): Promise<{ walkIn: IWalkIn; station: IStation }> {
    const found = await this.load(ownerId, id);
    await this.placeInLine([found.walkIn]);
    const { walkIn } = found;
    if (walkIn.occupiesCharger && walkIn.chargerIndex !== undefined)
      walkIn.stopBy = (await this.bookingRepository.nextHeldStartOnCharger(walkIn.stationId, walkIn.chargerIndex, new Date())) ?? undefined;
    return found;
  }

  async list(ownerId: string): Promise<OwnerWalkInList> {
    const stations = await this.stationClient.findByOwner(ownerId);
    const walkIns = await this.walkInRepository.listForStations(stations.map((s) => s._id));
    await this.placeInLine(walkIns);
    return { walkIns, stations };
  }

  /**
   * Reserves a charger for the driver. The charger must fit the car and must not be busy, and nobody with the same
   * connector may have asked earlier and still be waiting: the owner answers that request (or declines it) first.
   */
  async accept(ownerId: string, id: string, chargerIndex: number): Promise<IWalkIn> {
    await this.assertLiveSubscription(ownerId);
    const { walkIn, station } = await this.load(ownerId, id);
    if (walkIn.status !== "requested") throw conflict(WALKIN_MESSAGES.NOT_REQUESTED);
    const connector = station.connectors[chargerIndex];
    if (!connector) throw new AppError(WALKIN_MESSAGES.CHARGER_INVALID, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    if (connector.type !== walkIn.carConnectorType) throw new AppError(BOOKING_MESSAGES.CONNECTOR_MISMATCH, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    await this.placeInLine([walkIn]);
    if ((walkIn.queuePosition ?? 1) > 1) throw conflict(WALKIN_MESSAGES.NOT_NEXT);
    if (await this.bookingRepository.hasOngoingOnCharger(station._id, chargerIndex, walkIn._id)) throw conflict(WALKIN_MESSAGES.CHARGER_BUSY);

    // Booked slots come first: none may be running, and the next one must leave time to charge.
    const stopBy = await this.bookingRepository.nextHeldStartOnCharger(station._id, chargerIndex, new Date());
    if (stopBy && stopBy.getTime() - Date.now() < MIN_WALK_IN_GAP_MINUTES * 60_000) throw conflict(WALKIN_MESSAGES.CHARGER_BOOKED);

    let updated: IWalkIn | null;
    try {
      updated = await this.walkInRepository.transition(walkIn._id, ["requested"], {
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
    await this.notificationsService.notify(
      updated.userId.toString(),
      "Charger reserved",
      `${station.name} reserved ${updated.chargerId} for you. Charging starts once the station sets your battery levels.${stopBy ? ` It is booked from ${istText(stopBy)}, so you have to stop by then.` : ""}`,
    );
    return updated;
  }

  /** The station has no charger for this driver. A reason is required. */
  async reject(ownerId: string, id: string, reason: string): Promise<IWalkIn> {
    const { walkIn } = await this.load(ownerId, id);
    const updated = await this.walkInRepository.transition(walkIn._id, ["requested"], { status: "rejected", active: false, statusNote: reason, rejectedAt: new Date() });
    if (!updated) throw conflict(WALKIN_MESSAGES.NOT_REQUESTED);
    await this.notificationsService.notify(updated.userId.toString(), "Walk-in declined", `${updated.stationName} has no charger for you right now: ${reason}`);
    return updated;
  }

  /**
   * The station withdraws a reserved charger before charging starts. Nothing is charged, so nothing is refunded.
   * A request not yet accepted is declined instead (reject).
   */
  async cancelReservation(ownerId: string, id: string, reason: string): Promise<IWalkIn> {
    const { walkIn } = await this.load(ownerId, id);
    const updated = await this.walkInRepository.transition(walkIn._id, ["accepted"], {
      status: "cancelled",
      active: false,
      occupiesCharger: false,
      statusNote: `Cancelled by the station: ${reason}`,
      cancelledAt: new Date(),
    });
    if (!updated) throw conflict(WALKIN_MESSAGES.NOT_ACCEPTED);
    await this.notificationsService.notify(updated.userId.toString(), "Reservation cancelled", `${updated.stationName} cancelled the charger it reserved for you: ${reason}`);
    return updated;
  }

  /** Charging starts with the battery levels: the energy is worked out from the car's battery size. */
  async start(ownerId: string, id: string, soc: { current: number; target: number }): Promise<IWalkIn> {
    await this.assertLiveSubscription(ownerId);
    const { walkIn } = await this.load(ownerId, id);
    if (walkIn.status !== "accepted") throw conflict(WALKIN_MESSAGES.NOT_ACCEPTED);
    const valid = Number.isFinite(soc.current) && Number.isFinite(soc.target) && soc.current >= 0 && soc.current < soc.target && soc.target <= 100;
    if (!valid) throw new AppError(WALKIN_MESSAGES.SOC_INVALID, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    if (walkIn.chargerIndex !== undefined) {
      const next = await this.bookingRepository.nextHeldStartOnCharger(walkIn.stationId, walkIn.chargerIndex, new Date());
      if (next && next.getTime() <= Date.now()) throw conflict(WALKIN_MESSAGES.CHARGER_BOOKED);
    }
    const updated = await this.walkInRepository.transition(walkIn._id, ["accepted"], {
      status: "charging",
      socCurrent: soc.current,
      socTarget: soc.target,
      energyKwh: energyFromSoc(walkIn.carBatteryKwh, soc.current, soc.target),
      startedAt: new Date(),
    });
    if (!updated) throw conflict(WALKIN_MESSAGES.NOT_ACCEPTED);
    await this.notificationsService.notify(updated.userId.toString(), "Charging started", `Charging has started at ${updated.chargerId}. The exact cost shows when the station finishes.`);
    return updated;
  }

  /** The charger is free again: tells the owner who is next in line for it, if anyone. */
  private async promptForNext(ownerId: string, done: IWalkIn): Promise<void> {
    const waiting = await this.walkInRepository.findRequestedAtStations([done.stationId]);
    const positions = queuePositions(waiting);
    if (!waiting.some((w) => w.carConnectorType === done.carConnectorType && positions.get(w._id.toString()) === 1)) return;
    await this.notificationsService.notify(ownerId, "Next driver is waiting", `${done.chargerId} at ${done.stationName} is free. Reserve it for the next driver in line, in Walk-ins.`);
  }

  /** Charging is done: the energy delivered sets the exact price, at the tariff the driver asked at. The driver then pays. */
  async finish(ownerId: string, id: string, consumedKwh: number): Promise<IWalkIn> {
    const { walkIn } = await this.load(ownerId, id);
    if (walkIn.status !== "charging") throw conflict(WALKIN_MESSAGES.NOT_CHARGING);
    const consumed = Math.round(consumedKwh * 100) / 100;
    // The same cap as a booking (OwnerBookingsService.complete): the energy delivered cannot be more than the car's battery
    // holds, compared as the owner entered it, before rounding. A walk-in also needs some energy (more than 0 once rounded).
    if (!(Number.isFinite(consumedKwh) && consumed > 0 && consumedKwh <= walkIn.carBatteryKwh)) throw new AppError(WALKIN_MESSAGES.CONSUMED_INVALID, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    const consumedPaise = Math.round(consumed * walkIn.tariffPaisePerKwh);
    const updated = await this.walkInRepository.transition(walkIn._id, ["charging"], {
      status: "awaiting_payment",
      occupiesCharger: false,
      consumedKwh: consumed,
      consumedPaise,
      finishedAt: new Date(),
    });
    if (!updated) throw conflict(WALKIN_MESSAGES.NOT_CHARGING);
    await this.notificationsService.notify(
      updated.userId.toString(),
      "Charging finished",
      `${consumed} kWh at ${updated.chargerId}: ₹${(consumedPaise / 100).toFixed(2)}. Pay from your wallet to complete the session.`,
    );
    await this.promptForNext(ownerId, updated);
    return updated;
  }
}
