/*
 * The wallet service, as this service calls it. Each call is one operation: POST /internal/wallet/<operation> with its
 * arguments as Extended JSON, so ids and times arrive as ids and times.
 *
 * Three kinds of failure:
 *  - the operation refused (not enough money): an AppError, as final as if it had happened here;
 *  - the operation broke there: an Error carrying the wallet service's description of it;
 *  - no answer, or a broken one: WalletUnavailableError. The operation may or may not have happened; every write is keyed,
 *    so repeating it is safe.
 */
import mongoose from "mongoose";
import { AppError } from "../../errors/AppError";
import { SERVICE_KEY_HEADER, WALLET_ROUTES } from "../../constants/routes";
import type { IPlanWallet } from "../../interfaces/service/clients/IPlanWallet";
import type { ITopUpWallet } from "../../interfaces/service/clients/ITopUpWallet";
import { traceHeaders } from "../../utils/traceContext";

const { EJSON } = mongoose.mongo.BSON;
const TIMEOUT_MS = 10_000;

export class WalletUnavailableError extends Error {
  constructor(reason: string) {
    super(`The wallet service did not answer: ${reason}`);
    this.name = "WalletUnavailableError";
  }
}

interface Answer {
  ok: boolean;
  result?: unknown;
  error?: { status: number; code?: string; message: string };
  fault?: { name: string; codeName?: string; code?: number; message: string };
}

export class WalletClient implements IPlanWallet, ITopUpWallet {
  constructor(
    private _baseUrl: string,
    private _serviceKey: string,
  ) {}

  private async call<T>(operation: string, ...args: unknown[]): Promise<T> {
    let answer: Answer;
    try {
      const res = await fetch(this._baseUrl + WALLET_ROUTES.operation(operation), {
        method: "POST",
        headers: { ...traceHeaders(), "content-type": "application/json", [SERVICE_KEY_HEADER]: this._serviceKey },
        // Numbered, not a list, and undefined left out: an argument not given stays not given, and keeps its default there.
        body: EJSON.stringify({ count: args.length, args: Object.fromEntries(args.map((a, i) => [String(i), a])) }, { relaxed: true, ignoreUndefined: true }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      answer = EJSON.parse(await res.text(), { relaxed: true }) as Answer;
    } catch (e) {
      throw new WalletUnavailableError((e as Error).message.startsWith("status ") ? (e as Error).message : (e as Error).name);
    }
    if (!answer.ok) {
      if (answer.fault) {
        const { message, ...rest } = answer.fault;
        throw Object.assign(new Error(message), rest);
      }
      if (!answer.error) throw new WalletUnavailableError("unexpected answer");
      throw new AppError(answer.error.message, answer.error.status, answer.error.code);
    }
    return answer.result as T;
  }

  balanceOf(...a: Parameters<IPlanWallet["balanceOf"]>): ReturnType<IPlanWallet["balanceOf"]> {
    return this.call("balanceOf", ...a);
  }
  debitTaken(...a: Parameters<IPlanWallet["debitTaken"]>): ReturnType<IPlanWallet["debitTaken"]> {
    return this.call("debitTaken", ...a);
  }
  markerSeq(...a: Parameters<IPlanWallet["markerSeq"]>): ReturnType<IPlanWallet["markerSeq"]> {
    return this.call("markerSeq", ...a);
  }
  fenceEnergyDebit(...a: Parameters<IPlanWallet["fenceEnergyDebit"]>): ReturnType<IPlanWallet["fenceEnergyDebit"]> {
    return this.call("fenceEnergyDebit", ...a);
  }
  debitPlanOnce(...a: Parameters<IPlanWallet["debitPlanOnce"]>): ReturnType<IPlanWallet["debitPlanOnce"]> {
    return this.call("debitPlanOnce", ...a);
  }
  debitBlocked(...a: Parameters<IPlanWallet["debitBlocked"]>): ReturnType<IPlanWallet["debitBlocked"]> {
    return this.call("debitBlocked", ...a);
  }
  recordPlanDebit(...a: Parameters<IPlanWallet["recordPlanDebit"]>): ReturnType<IPlanWallet["recordPlanDebit"]> {
    return this.call("recordPlanDebit", ...a);
  }
  refundOnce(...a: Parameters<IPlanWallet["refundOnce"]>): ReturnType<IPlanWallet["refundOnce"]> {
    return this.call("refundOnce", ...a);
  }
  topUpOnce(...a: Parameters<ITopUpWallet["topUpOnce"]>): ReturnType<ITopUpWallet["topUpOnce"]> {
    return this.call("topUpOnce", ...a);
  }
  async settleEnergyMarker(...a: Parameters<IPlanWallet["settleEnergyMarker"]>): Promise<void> {
    await this.call("settleEnergyMarker", ...a);
  }
}
