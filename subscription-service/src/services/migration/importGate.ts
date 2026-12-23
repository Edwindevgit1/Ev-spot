/*
 * Plans and subscriptions used to live in the server's database, and then in the payment service's. Until they are here, this
 * service must not serve them: a paying owner would look like one with no plan, and could be charged for the month again.
 */
import { ERROR_CODES } from "../../constants/errorCodes";
import { AUTH_MESSAGES, COMMON_MESSAGES } from "../../constants/messages";
import { StatusCode } from "../../constants/statusCode";
import { AppError } from "../../errors/AppError";
import type { IPlanPayments } from "../../interfaces/service/clients/IPlanPayments";
import { READY_ID, SubscriptionMeta } from "../../models/subscriptionMeta.model";
import { Logger } from "../../utils/logger";
import type { ServerClient } from "../clients/server.client";

export class ImportGate {
  private _ready = false;

  constructor(
    private _server: Pick<ServerClient, "legacyPlanCount">,
    private _payments: Pick<IPlanPayments, "legacyPlanCount">,
  ) {}

  /** Throws 503 until the records are known to be here. Once they are, nothing is asked again. */
  async assertReady(): Promise<void> {
    if (this._ready) return;
    if (!(await SubscriptionMeta.exists({ _id: READY_ID }))) {
      const inPayments = await this.ask(() => this._payments.legacyPlanCount());
      const inServer = await this._server.legacyPlanCount();
      if (inPayments > 0 || inServer > 0) {
        Logger.error("Plans and subscriptions have not been brought over, so none are served. Run: npm run import:server", { paymentService: inPayments, server: inServer });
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
