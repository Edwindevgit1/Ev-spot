import ConnectDB from "./config/db";
import { getEnv } from "./config/env";
import { Logger } from "./utils/logger";

/** Fail fast: a service with a bad environment, or without its database or tables, must not take traffic. */
export async function start(): Promise<void> {
  try {
    getEnv();
  } catch (e) {
    // The logger needs the environment too.
    console.error((e as Error).message);
    process.exit(1);
  }
  try {
    // Also makes the tables and the unique indexes that stop money being held, recorded or counted twice.
    await new ConnectDB().connect();
  } catch (e) {
    Logger.error("Failed to start", e);
    setTimeout(() => process.exit(1), 200);
    throw e;
  }
}
