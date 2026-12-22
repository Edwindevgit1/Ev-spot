/*
 * The EV Spot server holds the wallet, the platform commission, drivers' cars, and which stations can be booked. Each
 * call is one operation: POST /internal/core/<operation> with its arguments. Values travel as Extended JSON, so ids and
 * times arrive as ids and times.
 *
 * Three kinds of failure. The booking steps treat the first as final and the other two alike:
 *  - the operation refused (not enough money): an AppError, as final as if it had happened here;
 *  - the operation broke on the server: an Error carrying the server's description of it, as if it had broken here;
 *  - no answer, or a broken one: CoreUnavailableError. The operation may or may not have happened, so anything held is
 *    kept and the request or the sweep repeats it, which is safe (every operation is keyed).
 */
import mongoose from "mongoose";
import type { ERROR_CODES } from "@/shared/constants/errorCodes";
import { SERVER_ROUTES, SERVICE_KEY_HEADER } from "@/shared/constants/routes";
import { AppError } from "@/shared/errors/AppError";
import type { ICommission, IEnergyMarker, IWalletHolds, IWalletLedger } from "@/interfaces/core/money";
import type { ICarSource, IStationSource } from "@/interfaces/core/sources";
import type { ICar } from "@/modules/car/car.types";
import type { IStation } from "@/modules/station/station.types";

const { EJSON } = mongoose.mongo.BSON;
const TIMEOUT_MS = 10_000;

export class CoreUnavailableError extends Error {
  constructor(reason: string) {
    super(`The EV Spot server did not answer: ${reason}`);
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

export type SessionKind = "booking" | "walk_in";

export class CoreClient {
  constructor(
    private _baseUrl: string,
    private _serviceKey: string,
  ) {}

  private async send(path: string, body: unknown): Promise<string> {
    let res: Response;
    try {
      res = await fetch(this._baseUrl + path, {
        method: "POST",
        headers: { "content-type": "application/json", [SERVICE_KEY_HEADER]: this._serviceKey },
        // Without ignoreUndefined an argument left undefined would arrive as null, and skip its default.
        body: EJSON.stringify(body as Record<string, unknown>, { relaxed: true, ignoreUndefined: true }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw new CoreUnavailableError((e as Error).name);
    }
    if (!res.ok) throw new CoreUnavailableError(`status ${res.status}`);
    return await res.text();
  }

  async call<T>(operation: string, ...args: unknown[]): Promise<T> {
    // Numbered, not a list: an argument left out stays left out, where a list would turn it into null.
    const text = await this.send(SERVER_ROUTES.CORE(operation), { count: args.length, args: Object.fromEntries(args.map((a, i) => [String(i), a])) });
    let answer: Answer;
    try {
      answer = EJSON.parse(text, { relaxed: true }) as Answer;
    } catch {
      throw new CoreUnavailableError("unreadable answer");
    }
    if (!answer.ok) {
      if (answer.fault) {
        const { message, ...rest } = answer.fault;
        throw Object.assign(new Error(message), rest);
      }
      if (!answer.error) throw new CoreUnavailableError("unexpected answer");
      throw new AppError(answer.error.message, answer.error.status, answer.error.code);
    }
    return answer.result as T;
  }

  /** Sends one booking or walk-in to the server's copy. */
  async sendCopy(kind: SessionKind, record: Record<string, unknown>): Promise<void> {
    await this.send(SERVER_ROUTES.SESSION_SYNC, { kind, record });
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
      const car = await this.call<ICar | null>("cars.findOwned", userId, carId);
      return car ? withId(car) : null;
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
