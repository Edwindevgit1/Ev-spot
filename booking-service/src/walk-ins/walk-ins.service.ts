import { HttpStatus, Injectable } from "@nestjs/common";
import { ObjectId } from "bson";
import { createHash } from "node:crypto";
import { BookingRepository } from "../bookings/infrastructure/persistence/booking.repository";
import { tariffOf } from "../bookings/charging-estimate";
import { CarClient } from "../clients/car/car.client";
import { StationClient } from "../clients/station/station.client";
import { CustomerDirectoryService } from "../clients/user/customer-directory.service";
import { ERROR_CODES } from "../constants/error-codes";
import { BOOKING_MESSAGES, CAR_MESSAGES, WALKIN_MESSAGES } from "../constants/messages";
import { EnergyPaymentService } from "../energy-payments/energy-payment.service";
import { NotificationsService } from "../notifications/notifications.service";
import { AppError } from "../utils/app-error";
import type { IWalkIn } from "./domain/walk-in";
import { queuePositions } from "./domain/walk-in-queue";
import { WalkInRepository } from "./infrastructure/persistence/walk-in.repository";

type DuplicateKeyError = { code?: number; keyPattern?: Record<string, unknown> };
const isDuplicate = (e: unknown): boolean => (e as DuplicateKeyError).code === 11000;
/** A duplicate on the driver's in-progress index: they already have a walk-in in progress. */
const isActiveDuplicate = (e: unknown): boolean => isDuplicate(e) && (e as DuplicateKeyError).keyPattern?.active !== undefined;

/** What a request key is bound to: the station and the car, normalised, in a fixed order. */
export const walkInRequestHash = (stationId: string, carId: string): string =>
  createHash("sha256")
    .update(JSON.stringify({ stationId: stationId.trim().toLowerCase(), carId: carId.trim().toLowerCase() }))
    .digest("hex");

/** The driver's side of a walk-in: ask for a charger here, cancel, and pay once the charge is finished. */
@Injectable()
export class WalkInsService {
  constructor(
    private readonly walkInRepository: WalkInRepository,
    private readonly carClient: CarClient,
    private readonly stationClient: StationClient,
    private readonly notificationsService: NotificationsService,
    /** Takes the driver's payment for the energy and pays the owner, with the platform's commission where the owner's plan takes one. */
    private readonly energyPaymentService: EnergyPaymentService,
    /** For the driver's name, which the owner sees. */
    private readonly customerDirectoryService: CustomerDirectoryService,
    /** For the booked slot a walk-in has to stop for. */
    private readonly bookingRepository: BookingRepository,
  ) {}

  /**
   * Asks the station for a charger now. With a `clientRequestId` the request is idempotent for this driver: a repeat with
   * the same station and car returns the walk-in it made (`replayed`, whatever its status now, and with nothing sent or
   * changed again), and the same key with another station or car is refused. Without a key it behaves exactly as before.
   */
  async request(userId: string, stationId: string, carId: string, clientRequestId?: string): Promise<{ walkIn: IWalkIn; replayed: boolean }> {
    const requestHash = clientRequestId ? walkInRequestHash(stationId, carId) : undefined;
    if (clientRequestId) {
      const earlier = await this.earlierWalkIn(userId, clientRequestId, requestHash!);
      if (earlier) return { walkIn: earlier, replayed: true };
    }

    const station = await this.stationClient.findApprovedById(stationId);
    if (!station) throw new AppError(WALKIN_MESSAGES.STATION_NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    if (station.status === "offline") throw new AppError(BOOKING_MESSAGES.STATION_OFFLINE, HttpStatus.CONFLICT, ERROR_CODES.STATION_OFFLINE);
    // Busy is about right now: slots can still be booked, but nobody can ask to charge at once.
    if (station.status === "busy") throw new AppError(BOOKING_MESSAGES.STATION_BUSY, HttpStatus.CONFLICT, ERROR_CODES.STATION_BUSY);
    const car = await this.carClient.findOwned(userId, carId);
    if (!car) throw new AppError(CAR_MESSAGES.NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    if (car.batteryKwh === undefined) throw new AppError(BOOKING_MESSAGES.CAR_INCOMPLETE, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    if (!station.connectors.some((c) => c.type === car.connectorType)) throw new AppError(BOOKING_MESSAGES.CONNECTOR_MISMATCH, HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION);
    const driver = (await this.customerDirectoryService.customers([userId])).get(userId);

    let walkIn: IWalkIn;
    try {
      walkIn = await this.walkInRepository.create({
        userId: new ObjectId(userId),
        ownerId: station.ownerId,
        stationId: station._id,
        stationName: station.name,
        ...(station.code ? { stationCode: station.code } : {}),
        carId: car._id,
        carLabel: car.registrationNumber ? `${car.nickname} · ${car.registrationNumber}` : car.nickname,
        carBatteryKwh: car.batteryKwh,
        carConnectorType: car.connectorType,
        ...(driver?.name ? { driverName: driver.name } : {}),
        tariffPaisePerKwh: tariffOf(station),
        active: true,
        occupiesCharger: false,
        status: "requested",
        requestedAt: new Date(),
        ...(clientRequestId ? { clientRequestId, requestHash } : {}),
      });
    } catch (e) {
      // A request with the same key that got there first made the walk-in (it may also be what tripped the in-progress
      // index): answer with that one. Only then is it the driver's other walk-in in progress.
      if (clientRequestId && isDuplicate(e)) {
        const earlier = await this.earlierWalkIn(userId, clientRequestId, requestHash!);
        if (earlier) return { walkIn: earlier, replayed: true };
      }
      if (isActiveDuplicate(e)) throw new AppError(WALKIN_MESSAGES.ALREADY_ACTIVE, HttpStatus.CONFLICT, ERROR_CODES.ALREADY_ACTIVE);
      throw e;
    }
    await this.notificationsService.notify(
      station.ownerId.toString(),
      "New walk-in",
      `${car.nickname} is at ${station.name} and wants to charge. Check a charger and accept or decline it in Walk-ins.`,
    );
    return { walkIn, replayed: false };
  }

  /** The walk-in this driver already made with this key, or null. The same key for another station or car is refused. */
  private async earlierWalkIn(userId: string, clientRequestId: string, requestHash: string): Promise<IWalkIn | null> {
    const earlier = await this.walkInRepository.findByRequestKey(userId, clientRequestId);
    if (!earlier) return null;
    if (earlier.requestHash !== requestHash) throw new AppError(WALKIN_MESSAGES.IDEMPOTENCY_KEY_REUSED, HttpStatus.CONFLICT, ERROR_CODES.IDEMPOTENCY_KEY_REUSED);
    return earlier;
  }

  async list(userId: string): Promise<IWalkIn[]> {
    const walkIns = await this.walkInRepository.listByUser(userId);
    for (const w of walkIns) {
      if (!w.occupiesCharger || w.chargerIndex === undefined) continue;
      w.stopBy = (await this.bookingRepository.nextHeldStartOnCharger(w.stationId, w.chargerIndex, new Date())) ?? undefined;
    }
    const waiting = walkIns.filter((w) => w.status === "requested");
    if (waiting.length === 0) return walkIns;
    const positions = queuePositions(await this.walkInRepository.findRequestedAtStations(waiting.map((w) => w.stationId)));
    for (const w of waiting) w.queuePosition = positions.get(w._id.toString());
    return walkIns;
  }

  /** Only before charging has started. Nothing is charged, so nothing is refunded. */
  async cancel(userId: string, id: string): Promise<IWalkIn> {
    const walkIn = await this.walkInRepository.findOwnedByUser(userId, id);
    if (!walkIn) throw new AppError(WALKIN_MESSAGES.NOT_FOUND, HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    const done = await this.walkInRepository.transition(walkIn._id, ["requested", "accepted"], {
      status: "cancelled",
      active: false,
      occupiesCharger: false,
      statusNote: "Cancelled by the driver.",
      cancelledAt: new Date(),
    });
    if (!done) throw new AppError(WALKIN_MESSAGES.CANNOT_CANCEL, HttpStatus.CONFLICT, ERROR_CODES.VALIDATION);
    await this.notificationsService.notify(done.ownerId.toString(), "Walk-in cancelled", `${done.carLabel} left ${done.stationName} before charging started.`);
    return done;
  }

  /**
   * Pays the exact cost of the finished session from the driver's wallet, through the energy payment engine: at most one debit
   * however the request is repeated, retried or interrupted, and the owner paid exactly once (PAYMENT-DESIGN.md). The session
   * completes only if the money is taken; the wallet never goes below zero.
   */
  async pay(userId: string, id: string, expectedAmountPaise?: number): Promise<IWalkIn> {
    return (await this.energyPaymentService.pay("walk_in", userId, id, expectedAmountPaise)) as unknown as IWalkIn;
  }
}
