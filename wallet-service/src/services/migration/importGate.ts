/*
 * Balances used to live in the server's database. Until they are here, this service must not show or move money: it would
 * show everyone zero, and a top-up made then would stand in the way of bringing the real balance over.
 */
import { ERROR_CODES } from "../../constants/errorCodes";
import { COMMON_MESSAGES } from "../../constants/messages";
import { StatusCode } from "../../constants/statusCode";
import { AppError } from "../../errors/AppError";
import { READY_ID, WalletMeta } from "../../models/walletMeta.model";
import type { ServerClient } from "../clients/server.client";
import { Logger } from "../../utils/logger";

export class ImportGate {
  private _ready = false;

  constructor(private _server: Pick<ServerClient, "legacyWalletCount">) {}

  /** Throws 503 until the wallets are known to be here. Once they are, nothing is asked again. */
  async assertReady(): Promise<void> {
    if (this._ready) return;
    if (!(await WalletMeta.exists({ _id: READY_ID }))) {
      const older = await this._server.legacyWalletCount();
      if (older > 0) {
        Logger.error("The server's wallets have not been brought over, so no balance is served. Run: npm run import:server", { wallets: older });
        throw new AppError(COMMON_MESSAGES.NOT_IMPORTED, StatusCode.SERVICE_UNAVAILABLE, ERROR_CODES.NOT_IMPORTED);
      }
      await WalletMeta.updateOne({ _id: READY_ID }, { $setOnInsert: { source: "fresh", at: new Date() } }, { upsert: true });
    }
    this._ready = true;
  }
}
