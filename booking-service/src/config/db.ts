import mongoose from "mongoose";
import { Logger } from "@/shared/utils/logger";
import { getEnv } from "./env";

/** One connection for the process. Mongoose is loaded once for the whole server, so every route shares it. */
export default class ConnectDB {
  public async connect(): Promise<void> {
    if (mongoose.connection.readyState === mongoose.ConnectionStates.connected) return;
    await mongoose.connect(getEnv().MONGODB_URI, { serverSelectionTimeoutMS: 10_000 });
    Logger.info(`MongoDB connected (${mongoose.connection.name})`);
  }

  public async disconnect(): Promise<void> {
    await mongoose.disconnect();
  }

  /** True when the database answers. Used by GET /ready. */
  public async ping(): Promise<boolean> {
    try {
      const result = await mongoose.connection.db?.admin().ping({ timeoutMS: 2_000 });
      return result?.ok === 1;
    } catch {
      return false;
    }
  }
}
