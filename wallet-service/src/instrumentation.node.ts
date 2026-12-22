import ConnectDB from "./config/db";
import { getEnv } from "./config/env";
import { Wallet, WalletTransaction } from "./models/wallet.model";
import { WalletMeta } from "./models/walletMeta.model";
import { Logger } from "./utils/logger";

/** Fail fast: a service with a bad environment, or without its database or unique indexes, must not take traffic. */
export async function start(): Promise<void> {
  try {
    getEnv();
  } catch (e) {
    // The logger needs the environment too.
    console.error((e as Error).message);
    process.exit(1);
  }
  try {
    await new ConnectDB().connect();
    // The unique indexes stop money being held, recorded or counted twice.
    await Promise.all([Wallet.init(), WalletTransaction.init(), WalletMeta.init()]);
  } catch (e) {
    Logger.error("Failed to start", e);
    setTimeout(() => process.exit(1), 200);
    throw e;
  }
}
