import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import authConfig from "./auth/config/auth.config";
import clientsConfig from "./clients/config/clients.config";
import appConfig from "./config/app.config";
import databaseConfig from "./database/config/database.config";
import { DatabaseModule } from "./database/database.module";
import { HealthModule } from "./health/health.module";
import legacyConfig from "./legacy-import/config/legacy.config";
import noticesConfig from "./notices/config/notices.config";
import notificationsConfig from "./notifications/config/notifications.config";
import { RateLimitModule } from "./rate-limit/rate-limit.module";
import { SubscriptionsModule } from "./subscriptions/subscriptions.module";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig, authConfig, clientsConfig, databaseConfig, legacyConfig, noticesConfig, notificationsConfig],
      // The npm scripts read .env. Were it read here, a test would use the development database.
      ignoreEnvFile: true,
    }),
    DatabaseModule,
    RateLimitModule,
    SubscriptionsModule,
    HealthModule,
  ],
})
export class AppModule {}
