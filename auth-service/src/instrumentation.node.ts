import ConnectDB from "@/config/db";
import { getEnv } from "@/config/env";
import { PasswordReset } from "@/models/passwordReset/passwordReset.model";
import { PendingSignup } from "@/models/pendingSignup/pendingSignup.model";
import { Session } from "@/models/session/session.model";
import { Credentials } from "@/models/credentials/credentials.model";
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
    // One account per email, one session per token, and the expiry of old codes all rest on these.
    await Promise.all([Credentials.init(), Session.init(), PendingSignup.init(), PasswordReset.init()]);
  } catch (e) {
    Logger.error("Failed to start", e);
    // Give the log line time to be written.
    setTimeout(() => process.exit(1), 200);
    throw e;
  }
}
