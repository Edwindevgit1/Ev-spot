import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Types } from "mongoose";
import type { AllConfigType } from "../../config/config.type";
import { WALLET_ROUTES } from "../../constants/routes";
import { OperationClient } from "../operation.client";
import { type EnergyMarker, type PlanDebit, WalletClient } from "./wallet.client";

export class WalletUnavailableError extends Error {
  constructor(reason: string) {
    super(`The wallet service did not answer: ${reason}`);
    this.name = "WalletUnavailableError";
  }
}

@Injectable()
export class HttpWalletClient extends WalletClient {
  private readonly operations: OperationClient;

  constructor(configService: ConfigService<AllConfigType>) {
    super();
    const { walletServiceUrl, internalServiceKey } = configService.getOrThrow("clients", { infer: true });
    this.operations = new OperationClient((operation) => walletServiceUrl + WALLET_ROUTES.operation(operation), internalServiceKey);
  }

  balanceOf(userId: string): Promise<number> {
    return this.operations.run(WalletUnavailableError, "balanceOf", userId);
  }

  debitTaken(userId: string, key: string): Promise<boolean> {
    return this.operations.run(WalletUnavailableError, "debitTaken", userId, key);
  }

  markerSeq(userId: string): Promise<number> {
    return this.operations.run(WalletUnavailableError, "markerSeq", userId);
  }

  fenceEnergyDebit(userId: string, key: string, gen: number): Promise<boolean> {
    return this.operations.run(WalletUnavailableError, "fenceEnergyDebit", userId, key, gen);
  }

  debitPlanOnce(userId: string, amountPaise: number, key: string, seen: number): Promise<PlanDebit> {
    return this.operations.run(WalletUnavailableError, "debitPlanOnce", userId, amountPaise, key, seen);
  }

  debitBlocked(userId: string, key: string, gen: number): Promise<boolean> {
    return this.operations.run(WalletUnavailableError, "debitBlocked", userId, key, gen);
  }

  recordPlanDebit(userId: string, marker: EnergyMarker, key: string, note: string): Promise<string> {
    return this.operations.run(WalletUnavailableError, "recordPlanDebit", userId, marker, key, note);
  }

  refundOnce(userId: string, amountPaise: number, key: string, bookingId: Types.ObjectId | undefined, note: string, seen?: number): Promise<string | null> {
    return this.operations.run(WalletUnavailableError, "refundOnce", userId, amountPaise, key, bookingId, note, ...(seen === undefined ? [] : [seen]));
  }

  async settleEnergyMarker(userId: string, key: string): Promise<void> {
    await this.operations.run(WalletUnavailableError, "settleEnergyMarker", userId, key);
  }

  topUpOnce(userId: string, amountPaise: number, key: string): Promise<{ added: boolean; balancePaise: number }> {
    return this.operations.run(WalletUnavailableError, "topUpOnce", userId, amountPaise, key);
  }
}
