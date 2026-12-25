import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { MongooseModule } from "@nestjs/mongoose";
import authConfig from "./auth/config/auth.config";
import clientsConfig from "./clients/config/clients.config";
import appConfig from "./config/app.config";
import { DashboardModule } from "./dashboard/dashboard.module";
import databaseConfig from "./database/config/database.config";
import { MongooseConfigService } from "./database/mongoose-config.service";
import { HealthModule } from "./health/health.module";
import legacyConfig from "./legacy-import/config/legacy.config";
import noticesConfig from "./notices/config/notices.config";
import notificationsConfig from "./notifications/config/notifications.config";
import paymentsConfig from "./payments/config/payments.config";
import { PaymentsModule } from "./payments/payments.module";
import { RateLimitModule } from "./rate-limit/rate-limit.module";
import topUpsConfig from "./top-ups/config/top-ups.config";
import { TopUpsModule } from "./top-ups/top-ups.module";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig, authConfig, clientsConfig, databaseConfig, legacyConfig, noticesConfig, notificationsConfig, paymentsConfig, topUpsConfig],
      // The npm scripts read .env. Were it read here, a test would use the development database and RabbitMQ.
      ignoreEnvFile: true,
    }),
    MongooseModule.forRootAsync({ useClass: MongooseConfigService }),
    RateLimitModule,
    PaymentsModule,
    TopUpsModule,
    DashboardModule,
    HealthModule,
  ],
})
export class AppModule {}
