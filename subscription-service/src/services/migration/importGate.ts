/*
 * Plans and subscriptions used to live in the old server's database, and then in the payment service's. Until they are here,
 * this service must not serve them: a paying owner would look like one with no plan, and could be charged for the month again.
 */
import { ERROR_CODES } from "../../constants/errorCodes";
import { AUTH_MESSAGES, COMMON_MESSAGES } from "../../constants/messages";
import { StatusCode } from "../../constants/statusCode";
import { AppError } from "../../errors/AppError";
import type { IPlanPayments } from "../../interfaces/service/clients/IPlanPayments";
import { READY_ID, SubscriptionMeta } from "../../models/subscriptionMeta.model";
import { Logger } from "../../utils/logger";

export class ImportGate {
  private _ready = false;

  constructor(
    /** LEGACY_DATA=none: the operator says there was never an older database. */
    private _noLegacyData: boolean,
    private _payments: Pick<IPlanPayments, "legacyPlanCount">,
  ) {}

  /** Throws 503 until the records are known to be here. Once they are, nothing is asked again. */
  async assertReady(): Promise<void> {
    if (this._ready) return;
    if (!(await SubscriptionMeta.exists({ _id: READY_ID }))) {
      // The payment service says how many plans it still holds itself, from when it had them.
      const inPayments = this._noLegacyData ? await this.ask(() => this._payments.legacyPlanCount()) : 0;
      if (!this._noLegacyData || inPayments > 0) {
        Logger.error("Older plans are not known to be here, so none are served. Run: npm run import:server, or set LEGACY_DATA=none if there was never an older database", {
          paymentService: inPayments,
        });
        throw new AppError(COMMON_MESSAGES.NOT_IMPORTED, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.NOT_IMPORTED);
      }
      await SubscriptionMeta.updateOne({ _id: READY_ID }, { $setOnInsert: { source: "fresh", at: new Date() } }, { upsert: true });
    }
    this._ready = true;
  }

  private async ask(count: () => Promise<number>): Promise<number> {
    try {
      return await count();
    } catch (e) {
      Logger.warn("Could not ask the payment service about older plans", { reason: (e as Error).message });
      throw new AppError(AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
    }
  }
}
