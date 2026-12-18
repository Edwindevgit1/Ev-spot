import { getDependencies } from "@/config/dependencies";
import ConnectDB from "@/config/db";
import { getEnv } from "@/config/env";
import { User } from "@/models/user/user.model";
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
  } catch (e) {
    Logger.error("Failed to start", e);
    setTimeout(() => process.exit(1), 200);
    throw e;
  }
  // Account changes the server has not taken yet (it was down, or this process stopped half way) are sent again.
  const sync = getDependencies().accountSync;
  sync.start(getEnv().SYNC_INTERVAL_MS);
  void sync.sweep();
}
