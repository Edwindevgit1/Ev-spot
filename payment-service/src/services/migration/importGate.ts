/*
 * Plan payments used to live in the old server's database. Until they are here, this service must not serve them: a paying
 * owner would look like one with no plan, and could be charged for the month again.
 */
import { ERROR_CODES } from "../../constants/errorCodes";
import { COMMON_MESSAGES } from "../../constants/messages";
import { StatusCode } from "../../constants/statusCode";
import { AppError } from "../../errors/AppError";
import { READY_ID, PaymentMeta } from "../../models/paymentMeta.model";
import { Logger } from "../../utils/logger";

export class ImportGate {
  private _ready = false;

  constructor(
    /** LEGACY_DATA=none: the operator says there was never an older database. */
    private _noLegacyData: boolean,
  ) {}

  /** Whether the records are known to be here. For the sweep, which must not act on half of them. */
  async isReady(): Promise<boolean> {
    return this._ready || this._noLegacyData || !!(await PaymentMeta.exists({ _id: READY_ID }));
  }

  /** Throws 503 until the records are known to be here. Once they are, nothing is asked again. */
  async assertReady(): Promise<void> {
    if (this._ready) return;
    if (!(await PaymentMeta.exists({ _id: READY_ID }))) {
      if (!this._noLegacyData) {
        Logger.error("Older plan payments are not known to be here, so none are served. Run: npm run import:server, or set LEGACY_DATA=none if there was never an older database");
        throw new AppError(COMMON_MESSAGES.NOT_IMPORTED, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.NOT_IMPORTED);
      }
      await PaymentMeta.updateOne({ _id: READY_ID }, { $setOnInsert: { source: "fresh", at: new Date() } }, { upsert: true });
    }
    this._ready = true;
  }
}
