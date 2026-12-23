import ConnectDB from "@/config/db";
import { getEnv } from "@/config/env";
import { Conversation } from "@/models/conversation.model";
import { Message } from "@/models/message.model";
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
    // One conversation per session and each message stored once rest on these.
    await Promise.all([Conversation.init(), Message.init()]);
  } catch (e) {
    Logger.error("Failed to start", e);
    setTimeout(() => process.exit(1), 200);
    throw e;
  }
}
