/* The wallet service, as this server calls it: see OperationClient. */
import { OperationClient } from "../../shared/clients/operationClient.js";
import type { IWalletHolds, IWalletReader } from "./wallet.types.js";

export class WalletClient extends OperationClient implements IWalletReader {
  constructor(baseUrl: string, serviceKey: string) {
    super("wallet", baseUrl, serviceKey);
  }

  balanceOf(...a: Parameters<IWalletReader["balanceOf"]>): ReturnType<IWalletReader["balanceOf"]> {
    return this.call("balanceOf", ...a);
  }
  listLedger(...a: Parameters<IWalletReader["listLedger"]>): ReturnType<IWalletReader["listLedger"]> {
    return this.call("listLedger", ...a);
  }
  listLedgerPage(...a: Parameters<IWalletReader["listLedgerPage"]>): ReturnType<IWalletReader["listLedgerPage"]> {
    return this.call("listLedgerPage", ...a);
  }
  countLedger(...a: Parameters<IWalletReader["countLedger"]>): ReturnType<IWalletReader["countLedger"]> {
    return this.call("countLedger", ...a);
  }
  platformTotalsByType(...a: Parameters<IWalletReader["platformTotalsByType"]>): ReturnType<IWalletReader["platformTotalsByType"]> {
    return this.call("platformTotalsByType", ...a);
  }
  totalsByType(...a: Parameters<IWalletReader["totalsByType"]>): ReturnType<IWalletReader["totalsByType"]> {
    return this.call("totalsByType", ...a);
  }
  listTransactions(...a: Parameters<IWalletReader["listTransactions"]>): ReturnType<IWalletReader["listTransactions"]> {
    return this.call("listTransactions", ...a);
  }

  /** The booking fees held too long to still be in flight, for the booking service's sweep (see coreOperations). */
  dueHolds(cutoff: Date, now: Date): Promise<IWalletHolds[]> {
    return this.call("dueHolds", cutoff, now);
  }
}
