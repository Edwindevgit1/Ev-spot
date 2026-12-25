import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { APP_GUARD } from "@nestjs/core";
import { AgentGuard } from "./agent/agent.guard";
import agentConfig from "./agent/config/agent.config";
import authConfig from "./auth/config/auth.config";
import { AvailabilityModule } from "./availability/availability.module";
import { BookingsModule } from "./bookings/bookings.module";
import { ChargingLinkModule } from "./charging-link/charging-link.module";
import { ChatLinkModule } from "./chat-link/chat-link.module";
import clientsConfig from "./clients/config/clients.config";
import appConfig from "./config/app.config";
import databaseConfig from "./database/config/database.config";
import { DatabaseModule } from "./database/database.module";
import { EnergyPaymentsModule } from "./energy-payments/energy-payments.module";
import { HealthModule } from "./health/health.module";
import { HousekeepingModule } from "./housekeeping/housekeeping.module";
import legacyConfig from "./legacy-import/config/legacy.config";
import noticesConfig from "./notices/config/notices.config";
import notificationsConfig from "./notifications/config/notifications.config";
import { RateLimitModule } from "./rate-limit/rate-limit.module";
import { ReportingModule } from "./reporting/reporting.module";
import sweepsConfig from "./sweeps/config/sweeps.config";
import { WalkInsModule } from "./walk-ins/walk-ins.module";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [agentConfig, appConfig, authConfig, clientsConfig, databaseConfig, legacyConfig, noticesConfig, notificationsConfig, sweepsConfig],
      // The npm scripts read .env. Were it read here, a test would use the development database and RabbitMQ.
      ignoreEnvFile: true,
    }),
    DatabaseModule,
    RateLimitModule,
    BookingsModule,
    WalkInsModule,
    AvailabilityModule,
    EnergyPaymentsModule,
    ChargingLinkModule,
    ChatLinkModule,
    ReportingModule,
    HousekeepingModule,
    HealthModule,
  ],
  // Before the controllers' own guards.
  providers: [{ provide: APP_GUARD, useClass: AgentGuard }],
})
export class AppModule {}
