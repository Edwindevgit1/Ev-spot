import { getDependencies } from "@/config/dependencies";
import ConnectDB from "@/config/db";
import { getEnv } from "@/config/env";
import { Car } from "@/models/car/car.model";
import { User } from "@/models/user/user.model";
import { prepareAccounts } from "@/services/migration/prepareAccounts";
import { Logger } from "@/utils/logger";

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
    // One account per email rests on this index.
    await User.init();
    await Car.init();
    await prepareAccounts();
  } catch (e) {
    Logger.error("Failed to start", e);
    setTimeout(() => process.exit(1), 200);
    throw e;
  }
  // Notices the notification service has not taken yet (it was down, or this process stopped half way) are sent again.
  const notices = getDependencies().accountNotices;
  notices.start(getEnv().SYNC_INTERVAL_MS);
  void notices.sweep();
}
