import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { ObjectId } from "bson";
import type { AllConfigType } from "../../config/config.type";
import { WALLET_ROUTES } from "../../constants/routes";
import { OperationClient } from "../operation.client";
import { type IEnergyMarker, type IWalletHolds, WalletClient } from "./wallet.client";

@Injectable()
export class HttpWalletClient extends WalletClient {
  private readonly operations: OperationClient;

  constructor(configService: ConfigService<AllConfigType>) {
    super();
    const { walletServiceUrl, internalServiceKey } = configService.getOrThrow("clients", { infer: true });
    this.operations = new OperationClient("wallet service", (operation) => walletServiceUrl + WALLET_ROUTES.operation(operation), internalServiceKey);
  }

  pay(): Promise<string> {
    return this.unkeyed("pay");
  }

  refund(): Promise<string> {
    return this.unkeyed("refund");
  }

  earn(): Promise<string> {
    return this.unkeyed("earn");
  }

  payForRequest(
    userId: string,
    amountPaise: number,
    bookingId: ObjectId,
    key: string,
    gen: number,
  ): Promise<{ status: "paid"; transactionId: string; cycle: number } | { status: "settled" | "fenced" }> {
    return this.operations.call("payForRequest", userId, amountPaise, bookingId, key, gen);
  }

  refundForRequest(userId: string, amountPaise: number, bookingId: ObjectId, key: string, gen: number): Promise<boolean> {
    return this.operations.call("refundForRequest", userId, amountPaise, bookingId, key, gen);
  }

  refundBookingFee(
    userId: string,
    amountPaise: number,
    bookingId: ObjectId,
    key: string,
    cycle: number,
    note: string,
  ): Promise<{ status: "refunded"; transactionId: string } | { status: "already" | "untracked" }> {
    return this.operations.call("refundBookingFee", userId, amountPaise, bookingId, key, cycle, note);
  }

  dueHolds(cutoff: Date, now: Date): Promise<IWalletHolds[]> {
    return this.operations.call("dueHolds", cutoff, now);
  }

  async recordFeeTaken(userId: string, amountPaise: number, key: string, cycle: number, bookingId?: ObjectId): Promise<void> {
    await this.operations.call("recordFeeTaken", userId, amountPaise, key, cycle, bookingId);
  }

  adoptHold(userId: string, key: string, gen: number): Promise<boolean> {
    return this.operations.call("adoptHold", userId, key, gen);
  }

  releaseAbandonedHold(userId: string, amountPaise: number, key: string, gen: number): Promise<boolean> {
    return this.operations.call("releaseAbandonedHold", userId, amountPaise, key, gen);
  }

  async writeAbandonedLines(userId: string, amountPaise: number, key: string, cycle: number, bookingId?: ObjectId): Promise<void> {
    await this.operations.call("writeAbandonedLines", userId, amountPaise, key, cycle, bookingId);
  }

  async deferHold(userId: string, key: string, attempts: number, retryAt: Date, reason: string): Promise<void> {
    await this.operations.call("deferHold", userId, key, attempts, retryAt, reason);
  }

  isFeeReleased(userId: string, key: string, cycle: number): Promise<boolean> {
    return this.operations.call("isFeeReleased", userId, key, cycle);
  }

  settleRequest(userId: string, key: string, gen: number): Promise<boolean> {
    return this.operations.call("settleRequest", userId, key, gen);
  }

  requestHoldState(userId: string, key: string): Promise<{ gen: number; state: "held" | "released" | "settled" } | null> {
    return this.operations.call("requestHoldState", userId, key);
  }

  // The defaults are filled in here: "now" is this service's clock.
  debitEnergyOnce(
    userId: string,
    amountPaise: number,
    key: string,
    now = new Date(),
    gen = 1,
    seen?: number,
  ): Promise<{ status: "debited" | "already"; marker: IEnergyMarker } | { status: "insufficient" } | { status: "fenced" }> {
    return this.operations.call("debitEnergyOnce", userId, amountPaise, key, now, gen, seen);
  }

  fenceEnergyDebit(userId: string, key: string, gen: number): Promise<boolean> {
    return this.operations.call("fenceEnergyDebit", userId, key, gen);
  }

  markerSeq(userId: string): Promise<number> {
    return this.operations.call("markerSeq", userId);
  }

  energyDebitExists(userId: string, key: string): Promise<boolean> {
    return this.operations.call("energyDebitExists", userId, key);
  }

  async settleEnergyMarker(userId: string, key: string): Promise<void> {
    await this.operations.call("settleEnergyMarker", userId, key);
  }

  recordEnergyDebit(userId: string, marker: IEnergyMarker, key: string, note: string, bookingId?: ObjectId): Promise<string> {
    return this.operations.call("recordEnergyDebit", userId, marker, key, note, bookingId);
  }

  creditEnergyOnce(ownerId: string, amountPaise: number, key: string, now = new Date(), seen?: number): Promise<{ status: "credited" | "already"; marker: IEnergyMarker } | { status: "stale" }> {
    return this.operations.call("creditEnergyOnce", ownerId, amountPaise, key, now, seen);
  }

  recordEnergyCredit(ownerId: string, marker: IEnergyMarker, key: string, note: string, bookingId?: ObjectId): Promise<string> {
    return this.operations.call("recordEnergyCredit", ownerId, marker, key, note, bookingId);
  }

  refundOnce(userId: string, amountPaise: number, key: string, bookingId: ObjectId | undefined, note: string, seen?: number): Promise<string | null> {
    return this.operations.call("refundOnce", userId, amountPaise, key, bookingId, note, seen);
  }

  openHolds(): Promise<IWalletHolds[]> {
    return this.operations.call("openHolds");
  }

  private unkeyed(name: string): Promise<never> {
    return Promise.reject(new Error(`wallet.${name} has no key, so it is not made over the network`));
  }
}
