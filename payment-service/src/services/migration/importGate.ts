/*
 * Plans and their payments used to live in the server's database. Until they are here, this service must not serve them: a
 * paying owner would look like one with no plan, and could be charged for the month again.
 */
import { ERROR_CODES } from "../../constants/errorCodes";
import { COMMON_MESSAGES } from "../../constants/messages";
import { StatusCode } from "../../constants/statusCode";
import { AppError } from "../../errors/AppError";
import { READY_ID, PaymentMeta } from "../../models/paymentMeta.model";
import type { ServerClient } from "../clients/server.client";
import { Logger } from "../../utils/logger";

export class ImportGate {
  private _ready = false;

  constructor(private _server: Pick<ServerClient, "legacyPaymentCount">) {}

  /** Whether the records are known to be here, without asking the server. For the sweep, which must not act on half of them. */
  async isReady(): Promise<boolean> {
    return this._ready || !!(await PaymentMeta.exists({ _id: READY_ID }));
  }

  /** Throws 503 until the records are known to be here. Once they are, nothing is asked again. */
  async assertReady(): Promise<void> {
    if (this._ready) return;
    if (!(await PaymentMeta.exists({ _id: READY_ID }))) {
      const older = await this._server.legacyPaymentCount();
      if (older > 0) {
        Logger.error("The server's plans and payments have not been brought over, so none are served. Run: npm run import:server", { records: older });
        throw new AppError(COMMON_MESSAGES.NOT_IMPORTED, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.NOT_IMPORTED);
      }
      await PaymentMeta.updateOne({ _id: READY_ID }, { $setOnInsert: { source: "fresh", at: new Date() } }, { upsert: true });
    }
    this._ready = true;
  }
}
