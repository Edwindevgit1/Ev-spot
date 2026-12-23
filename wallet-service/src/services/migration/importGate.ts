/*
 * Balances used to live in the old server's database. Until they are here, this service must not show or move money: it
 * would show everyone zero, and a top-up made then would stand in the way of bringing the real balance over.
 */
import { ERROR_CODES } from "../../constants/errorCodes";
import { COMMON_MESSAGES } from "../../constants/messages";
import { StatusCode } from "../../constants/statusCode";
import { AppError } from "../../errors/AppError";
import { WalletMetaRepository } from "../../repositories/walletMeta.repository";
import { Logger } from "../../utils/logger";

export class ImportGate {
  private _ready = false;

  constructor(
    /** LEGACY_DATA=none: the operator says there was never an older database. */
    private _noLegacyData: boolean,
    private _meta: WalletMetaRepository = new WalletMetaRepository(),
  ) {}

  /** Throws 503 until the wallets are known to be here. Once they are, nothing is asked again. */
  async assertReady(): Promise<void> {
    if (this._ready) return;
    if (!(await this._meta.ready())) {
      if (!this._noLegacyData) {
        Logger.error("Older wallets are not known to be here, so no balance is served. Run: npm run import:server, or set LEGACY_DATA=none if there was never an older database");
        throw new AppError(COMMON_MESSAGES.NOT_IMPORTED, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.NOT_IMPORTED);
      }
      await this._meta.markReady("fresh");
    }
    this._ready = true;
  }
}
