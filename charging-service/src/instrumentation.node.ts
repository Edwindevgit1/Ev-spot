import ConnectDB from "@/config/db";
import { getDependencies } from "@/config/dependencies";
import { getEnv } from "@/config/env";
import { Charger } from "@/models/charger.model";
import { ChargingRecord } from "@/models/chargingRecord.model";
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
    // One session at a time on a charger, and one charger per key, rest on these indexes.
    await Promise.all([Charger.init(), ChargingRecord.init()]);
  } catch (e) {
    Logger.error("Failed to start", e);
    setTimeout(() => process.exit(1), 200);
    throw e;
  }
  // Readings the booking service has not taken yet (it was away, or this process stopped half way) are sent again.
  const reporter = getDependencies().energyReporter;
  reporter.start(getEnv().REPORT_RETRY_INTERVAL_MS);
  void reporter.sweep();
}
