import mongoose from "mongoose";
import { ERROR_CODES } from "../../../shared/constants/errorCodes.js";
import { BOOKING_MESSAGES, CAR_MESSAGES, WALKIN_MESSAGES, WALLET_MESSAGES } from "../../../shared/constants/messages.js";
import { StatusCode } from "../../../shared/constants/statusCode.js";
import { AppError } from "../../../shared/errors/AppError.js";
import type { CarRepository } from "../../car/repositories/car.repository.js";
import { User } from "../../auth/models/user/user.model.js";
import type { CommissionService } from "../../subscription/services/commission.service.js";
import type { StationRepository } from "../../station/repositories/station.repository.js";
import type { WalletService } from "../../wallet/services/wallet.service.js";
import { tariffOf, type Notify } from "../../booking/services/booking.service.js";
import type { WalkInRepository } from "../repositories/walkIn.repository.js";
import type { IWalkIn } from "../models/walkIn.model.js";

/** A duplicate on the driver's own index: they already have a walk-in in progress. */
const isActiveDuplicate = (e: unknown): boolean =>
  (e as { code?: number; keyPattern?: Record<string, unknown> }).code === 11000 && (e as { keyPattern?: Record<string, unknown> }).keyPattern?.userId !== undefined;

/** The driver's side of a walk-in: ask for a charger here, cancel, and pay once the charge is finished. */
export class WalkInService {
  constructor(
    private _walkIns: WalkInRepository,
    private _wallet: WalletService,
    private _cars: CarRepository,
    private _stations: StationRepository,
    private _notify: Notify,
    /** Takes the platform's commission from a paid session when the owner is on the commission plan. */
    private _commission?: CommissionService,
  ) {}

  async request(userId: string, stationId: string, carId: string): Promise<IWalkIn> {
    const station = await this._stations.findApprovedById(stationId);
    if (!station) throw new AppError(WALKIN_MESSAGES.STATION_NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    const car = await this._cars.findOwned(userId, carId);
    if (!car) throw new AppError(CAR_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    if (car.batteryKwh === undefined) throw new AppError(BOOKING_MESSAGES.CAR_INCOMPLETE, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    if (!station.connectors.some((c) => c.type === car.connectorType)) throw new AppError(BOOKING_MESSAGES.CONNECTOR_MISMATCH, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION);
    const driver = await User.findById(userId).select("name");

    let walkIn: IWalkIn;
    try {
      walkIn = await this._walkIns.create({
        userId: new mongoose.Types.ObjectId(userId),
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
      });
    } catch (e) {
      if (isActiveDuplicate(e)) throw new AppError(WALKIN_MESSAGES.ALREADY_ACTIVE, StatusCode.CONFLICT, ERROR_CODES.VALIDATION);
      throw e;
    }
    await this._notify(station.ownerId.toString(), "New walk-in", `${car.nickname} is at ${station.name} and wants to charge. Check a charger and accept or decline it in Walk-ins.`);
    return walkIn;
  }

  async list(userId: string): Promise<IWalkIn[]> {
    return await this._walkIns.listByUser(userId);
  }

  /** Only before charging has started. Nothing is charged, so nothing is refunded. */
  async cancel(userId: string, id: string): Promise<IWalkIn> {
    const walkIn = await this._walkIns.findOwnedByUser(userId, id);
    if (!walkIn) throw new AppError(WALKIN_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    const done = await this._walkIns.transition(walkIn._id, ["requested", "accepted"], {
      status: "cancelled",
      active: false,
      occupiesCharger: false,
      statusNote: "Cancelled by the driver.",
      cancelledAt: new Date(),
    });
    if (!done) throw new AppError(WALKIN_MESSAGES.CANNOT_CANCEL, StatusCode.CONFLICT, ERROR_CODES.VALIDATION);
    await this._notify(done.ownerId.toString(), "Walk-in cancelled", `${done.carLabel} left ${done.stationName} before charging started.`);
    return done;
  }

  /**
   * Pays the exact cost of the finished session from the driver's wallet. The session completes only if the money is
   * taken; the wallet never goes below zero.
   */
  async pay(userId: string, id: string): Promise<IWalkIn> {
    const walkIn = await this._walkIns.findOwnedByUser(userId, id);
    if (!walkIn) throw new AppError(WALKIN_MESSAGES.NOT_FOUND, StatusCode.NOT_FOUND, ERROR_CODES.NOT_FOUND);
    const amountPaise = walkIn.consumedPaise;
    if (walkIn.status !== "awaiting_payment" || !amountPaise) throw new AppError(WALKIN_MESSAGES.NOT_AWAITING_PAYMENT, StatusCode.CONFLICT, ERROR_CODES.VALIDATION);

    // Money first (refused when the balance is short), then the status. If the status already changed, the money goes back.
    const paymentTransactionId = await this._wallet.pay(userId, amountPaise, undefined, `${WALLET_MESSAGES.ENERGY_CHARGE_NOTE} at ${walkIn.stationName}`);
    const done = await this._walkIns.transition(walkIn._id, ["awaiting_payment"], {
      status: "completed",
      active: false,
      completedAt: new Date(),
      paymentTransactionId,
      ownerEarnedPaise: amountPaise,
    });
    if (!done) {
      await this._wallet.refund(userId, amountPaise, undefined, WALLET_MESSAGES.REFUND_UNUSED_NOTE);
      throw new AppError(WALKIN_MESSAGES.NOT_AWAITING_PAYMENT, StatusCode.CONFLICT, ERROR_CODES.VALIDATION);
    }
    await this.payOwner(done, amountPaise);
    await this._notify(done.ownerId.toString(), "Walk-in paid", `${done.carLabel} paid ₹${(amountPaise / 100).toFixed(2)} for ${done.consumedKwh ?? 0} kWh at ${done.stationName}.`);
    return done;
  }

  /** The owner is credited the session's price, less the platform's commission when their plan takes one. */
  private async payOwner(walkIn: IWalkIn, grossPaise: number): Promise<void> {
    const ownerId = walkIn.ownerId.toString();
    if (this._commission) {
      const split = await this._commission.split({ _id: walkIn._id, ownerId: walkIn.ownerId, stationId: walkIn.stationId, userId: walkIn.userId }, grossPaise);
      if (split.alreadyProcessed) return;
      if (split.record) {
        const note = `${WALLET_MESSAGES.EARNING_NOTE} (after ${split.record.commissionPercent}% platform commission)`;
        const txId = split.netPaise > 0 ? await this._wallet.earn(ownerId, split.netPaise, undefined, note) : null;
        await this._commission.markCredited(split.record._id, txId);
        return;
      }
    }
    await this._wallet.earn(ownerId, grossPaise, undefined);
  }
}
