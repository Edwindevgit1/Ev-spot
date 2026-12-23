import ConnectDB from "@/config/db";
import { getDependencies } from "@/config/dependencies";
import { getEnv } from "@/config/env";
import { FavoriteStation } from "@/models/favorite/favorite.model";
import { Station } from "@/models/station/station.model";
import { prepareStations } from "@/services/migration/prepareStations";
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
    // One row per driver and station rests on this one.
    await FavoriteStation.init();
    await prepareStations();
  } catch (e) {
    Logger.error("Failed to start", e);
    setTimeout(() => process.exit(1), 200);
    throw e;
  }
  // Notices the notification service has not taken yet (it was down, or this process stopped half way) are sent again.
  const notices = getDependencies().stationNotices;
  notices.start(getEnv().SYNC_INTERVAL_MS);
  void notices.sweep();
}
