import ConnectDB from "@/config/db";
import { getDependencies } from "@/config/dependencies";
import { getEnv } from "@/config/env";
import { purgeExpired } from "@/services/housekeeping";
import { Logger } from "@/shared/utils/logger";

const PURGE_INTERVAL_MS = 60_000;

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
    // Also makes the tables and indexes: one booking per charger slot, one hour per driver, one record per request key.
    await new ConnectDB().connect();
  } catch (e) {
    Logger.error("Failed to start", e);
    setTimeout(() => process.exit(1), 200);
    throw e;
  }
  for (const job of getDependencies().jobs()) job.start();
  setInterval(() => void purgeExpired().catch((e) => Logger.warn("Could not remove expired records", e)), PURGE_INTERVAL_MS).unref();
}
