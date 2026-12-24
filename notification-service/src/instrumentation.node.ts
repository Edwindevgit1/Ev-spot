import ConnectDB from "@/config/db";
import { getDependencies } from "@/config/dependencies";
import { getEnv } from "@/config/env";
import { Notification } from "@/models/notification/notification.model";
import { Logger } from "@/utils/logger";

/** Fail fast: a service with a bad environment, or without its database or indexes, must not take traffic. */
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
    // Each notice stored once, and old ones removed, rest on these.
    await Notification.init();
  } catch (e) {
    Logger.error("Failed to start", e);
    setTimeout(() => process.exit(1), 200);
    throw e;
  }
  getDependencies().noticeConsumer?.start();
}
