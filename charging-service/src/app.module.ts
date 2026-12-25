import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import authConfig from "./auth/config/auth.config";
import chargingConfig from "./charging/config/charging.config";
import { ChargingModule } from "./charging/charging.module";
import clientsConfig from "./clients/config/clients.config";
import appConfig from "./config/app.config";
import databaseConfig from "./database/config/database.config";
import { DatabaseModule } from "./database/database.module";
import { HealthModule } from "./health/health.module";
import { RateLimitModule } from "./rate-limit/rate-limit.module";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig, authConfig, chargingConfig, clientsConfig, databaseConfig],
      // The npm scripts read .env. Were it read here, a test would use the development database.
      ignoreEnvFile: true,
    }),
    DatabaseModule,
    RateLimitModule,
    ChargingModule,
    HealthModule,
  ],
})
export class AppModule {}
