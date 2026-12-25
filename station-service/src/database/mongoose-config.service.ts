import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { MongooseModuleOptions, MongooseOptionsFactory } from "@nestjs/mongoose";
import type { Connection } from "mongoose";
import type { AllConfigType } from "../config/config.type";

@Injectable()
export class MongooseConfigService implements MongooseOptionsFactory {
  private readonly logger = new Logger(MongooseConfigService.name);

  constructor(private readonly configService: ConfigService<AllConfigType>) {}

  createMongooseOptions(): MongooseModuleOptions {
    return {
      uri: this.configService.getOrThrow("database.url", { infer: true }),
      serverSelectionTimeoutMS: 10_000,
      // A service without its database must not start: whatever runs it tries again.
      retryAttempts: 0,
      onConnectionCreate: (connection: Connection) => {
        connection.on("connected", () => this.logger.log(`MongoDB connected (${connection.name})`));
        return connection;
      },
    };
  }
}
