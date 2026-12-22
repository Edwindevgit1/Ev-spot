import ConnectDB from "@/config/db";
import { getDependencies } from "@/config/dependencies";
import { getEnv } from "@/config/env";
import { Station } from "@/models/station/station.model";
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
    // One station per code rests on this index.
    await Station.init();
  } catch (e) {
    Logger.error("Failed to start", e);
    setTimeout(() => process.exit(1), 200);
    throw e;
  }
  // Station changes the server has not taken yet (it was down, or this process stopped half way) are sent again.
  const sync = getDependencies().stationSync;
  sync.start(getEnv().SYNC_INTERVAL_MS);
  void sync.sweep();
}
