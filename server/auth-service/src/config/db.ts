import mongoose from "mongoose";
import { Logger } from "../utils/logger.js";
import { env } from "./env.js";

export default class connectDB {
  public async connect(): Promise<void> {
    await mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 10_000 });
    Logger.info(`MongoDB connected (${mongoose.connection.name})`);
  }

  public async disconnect(): Promise<void> {
    await mongoose.disconnect();
  }
}
