/*
 * What other services hold for this one: the wallet service every balance; the payment service the platform
 * commission; the subscription service owners' plans; the station service which stations can be booked; the user service
 * drivers' cars. A wallet, commission, plan or station call is one operation: POST /internal/wallet/<operation>,
 * /internal/payment/<operation>, /internal/subscription/<operation> or /internal/station/<operation> with its arguments.
 * Values travel as Extended JSON, so ids and times arrive as ids and times.
 *
 * Three kinds of failure. The booking steps treat the first as final and the other two alike:
 *  - the operation refused (not enough money): an AppError, as final as if it had happened here;
 *  - the operation broke over there: an Error carrying that service's description of it, as if it had broken here;
 *  - no answer, or a broken one: CoreUnavailableError. The operation may or may not have happened, so anything held is
 *    kept and the request or the sweep repeats it, which is safe (every operation is keyed).
 */
import { isId } from "@/shared/db/documents";
import { ObjectId, BSON } from "bson";
import type { ERROR_CODES } from "@/shared/constants/errorCodes";
import { PAYMENT_ROUTES, SERVICE_KEY_HEADER, STATION_ROUTES, SUBSCRIPTION_ROUTES, WALLET_ROUTES } from "@/shared/constants/routes";
import { AppError } from "@/shared/errors/AppError";
import type { ICommission, IEnergyMarker, IWalletHolds, IWalletLedger } from "@/interfaces/core/money";
import type { ICarSource, IStationSource } from "@/interfaces/core/sources";
import type { IUserServiceClient } from "@/interfaces/service/clients/IUserServiceClient";
import type { IStation } from "@/modules/station/station.types";
import { traceHeaders } from "@/utils/traceContext";

const { EJSON } = BSON;
const TIMEOUT_MS = 10_000;

export class CoreUnavailableError extends Error {
  constructor(reason: string, who = "other service") {
    super(`The ${who} did not answer: ${reason}`);
    this.name = "CoreUnavailableError";
  }
}

interface Answer {
  ok: boolean;
  result?: unknown;
  error?: { status: number; code?: (typeof ERROR_CODES)[keyof typeof ERROR_CODES]; message: string };
  fault?: { name: string; codeName?: string; code?: number; message: string };
}

/** Adds the `id` string a stored document has. */
const withId = <T extends { _id: { toString(): string } }>(row: T): T & { id: string } => ({ ...row, id: row._id.toString() });

export class CoreClient {
  constructor(
    private _serviceKey: string,
    private _walletUrl: string,
    private _paymentUrl: string,
    private _subscriptionUrl: string,
    private _stationUrl: string,
    private _users: Pick<IUserServiceClient, "car">,
  ) {}

  /** Where an operation is answered. */
  private route(operation: string): { url: string; who: string } {
    if (operation.startsWith("wallet.")) return { url: this._walletUrl + WALLET_ROUTES.OPERATION(operation.slice("wallet.".length)), who: "wallet service" };
    if (operation.startsWith("commission.")) return { url: this._paymentUrl + PAYMENT_ROUTES.OPERATION(operation), who: "payment service" };
    if (operation.startsWith("subscriptions.")) return { url: this._subscriptionUrl + SUBSCRIPTION_ROUTES.OPERATION(operation), who: "subscription service" };
    if (operation.startsWith("stations.")) return { url: this._stationUrl + STATION_ROUTES.OPERATION(operation), who: "station service" };
    throw new Error(`No service answers ${operation}`);
  }

  private async send(url: string, body: unknown, who?: string): Promise<string> {
    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { ...traceHeaders(), "content-type": "application/json", [SERVICE_KEY_HEADER]: this._serviceKey },
        // Without ignoreUndefined an argument left undefined would arrive as null, and skip its default.
        body: EJSON.stringify(body as Record<string, unknown>, { relaxed: true, ignoreUndefined: true }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw new CoreUnavailableError((e as Error).name, who);
    }
    if (!res.ok) throw new CoreUnavailableError(`status ${res.status}`, who);
    return await res.text();
  }

  async call<T>(operation: string, ...args: unknown[]): Promise<T> {
    // Numbered, not a list: an argument left out stays left out, where a list would turn it into null.
    const { url, who } = this.route(operation);
    const text = await this.send(url, { count: args.length, args: Object.fromEntries(args.map((a, i) => [String(i), a])) }, who);
    let answer: Answer;
    try {
      answer = EJSON.parse(text, { relaxed: true }) as Answer;
    } catch {
      throw new CoreUnavailableError("unreadable answer", who);
    }
    if (!answer.ok) {
      if (answer.fault) {
        const { message, ...rest } = answer.fault;
        throw Object.assign(new Error(message), rest);
      }
      if (!answer.error) throw new CoreUnavailableError("unexpected answer", who);
      throw new AppError(answer.error.message, answer.error.status, answer.error.code);
    }
    return answer.result as T;
  }

  /** The booking fees the wallet holds and has not finished with, for the operator's report. */
  openHolds(): Promise<IWalletHolds[]> {
    return this.call("wallet.openHolds");
  }

  ownerSubscribed(ownerId: string): Promise<boolean> {
    return this.call("subscriptions.ownerHasLiveSubscription", ownerId);
  }

  readonly wallet: IWalletLedger = {
    pay: () => this.unkeyed("pay"),
    refund: () => this.unkeyed("refund"),
    earn: () => this.unkeyed("earn"),
    payForRequest: (...a) => this.call("wallet.payForRequest", ...a),
    refundForRequest: (...a) => this.call("wallet.refundForRequest", ...a),
    refundBookingFee: (...a) => this.call("wallet.refundBookingFee", ...a),
    dueHolds: (...a) => this.call("wallet.dueHolds", ...a),
    recordFeeTaken: (...a) => this.call("wallet.recordFeeTaken", ...a),
    adoptHold: (...a) => this.call("wallet.adoptHold", ...a),
    releaseAbandonedHold: (...a) => this.call("wallet.releaseAbandonedHold", ...a),
    writeAbandonedLines: (...a) => this.call("wallet.writeAbandonedLines", ...a),
    deferHold: (...a) => this.call("wallet.deferHold", ...a),
    isFeeReleased: (...a) => this.call("wallet.isFeeReleased", ...a),
    settleRequest: (...a) => this.call("wallet.settleRequest", ...a),
    requestHoldState: (...a) => this.call("wallet.requestHoldState", ...a),
    // The defaults are filled in here: "now" is this service's clock, as it was when the wallet ran in this process.
    debitEnergyOnce: (userId, amountPaise, key, now = new Date(), gen = 1, seen) =>
      this.call<{ status: "debited" | "already"; marker: IEnergyMarker }>("wallet.debitEnergyOnce", userId, amountPaise, key, now, gen, seen),
    fenceEnergyDebit: (...a) => this.call("wallet.fenceEnergyDebit", ...a),
    markerSeq: (...a) => this.call("wallet.markerSeq", ...a),
    energyDebitExists: (...a) => this.call("wallet.energyDebitExists", ...a),
    settleEnergyMarker: (...a) => this.call("wallet.settleEnergyMarker", ...a),
    recordEnergyDebit: (...a) => this.call("wallet.recordEnergyDebit", ...a),
    creditEnergyOnce: (ownerId, amountPaise, key, now = new Date(), seen) => this.call("wallet.creditEnergyOnce", ownerId, amountPaise, key, now, seen),
    recordEnergyCredit: (...a) => this.call("wallet.recordEnergyCredit", ...a),
    refundOnce: (...a) => this.call("wallet.refundOnce", ...a),
  };

  readonly commission: ICommission = {
    split: (...a) => this.call("commission.split", ...a),
    decideFor: (...a) => this.call("commission.decideFor", ...a),
    findFor: (...a) => this.call("commission.findFor", ...a),
    markCredited: (...a) => this.call("commission.markCredited", ...a),
  };

  readonly cars: ICarSource = {
    findOwned: async (userId, carId) => {
      if (!isId(userId) || !isId(carId)) return null;
      let car;
      try {
        car = await this._users.car(userId, carId);
      } catch (e) {
        // No answer is not a refusal: the request is repeated, as for any other service.
        throw new CoreUnavailableError((e as Error).message, "user service");
      }
      if (!car) return null;
      return { ...car, id: car.id, _id: new ObjectId(car.id), userId: new ObjectId(userId) };
    },
  };

  readonly stations: IStationSource = {
    findApprovedById: async (stationId) => {
      const station = await this.call<IStation | null>("stations.findApprovedById", stationId);
      return station ? withId(station) : null;
    },
    findApprovedByIds: async (ids) => (await this.call<IStation[]>("stations.findApprovedByIds", ids)).map(withId),
    findByOwner: async (ownerId) => (await this.call<IStation[]>("stations.findByOwner", ownerId)).map(withId),
  };

  private unkeyed(name: string): Promise<never> {
    return Promise.reject(new Error(`wallet.${name} has no key, so it is not made over the network`));
  }
}
