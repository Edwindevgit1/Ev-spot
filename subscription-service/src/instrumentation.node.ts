import ConnectDB from "./config/db";
import { getDependencies } from "./config/dependencies";
import { getEnv } from "./config/env";
import { ensurePlanIndexes } from "./config/indexes";
import { NotificationOutbox } from "./models/notificationOutbox.model";
import { SubscriptionMeta } from "./models/subscriptionMeta.model";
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
    await ensurePlanIndexes();
    await Promise.all([SubscriptionMeta.init(), NotificationOutbox.init()]);
  } catch (e) {
    Logger.error("Failed to start", e);
    setTimeout(() => process.exit(1), 200);
    throw e;
  }
  for (const job of getDependencies().jobs()) job.start();
}
