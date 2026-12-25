import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { APP_GUARD } from "@nestjs/core";
import { MongooseModule } from "@nestjs/mongoose";
import { AgentGuard } from "./agent/agent.guard";
import agentConfig from "./agent/config/agent.config";
import authConfig from "./auth/config/auth.config";
import clientsConfig from "./clients/config/clients.config";
import appConfig from "./config/app.config";
import databaseConfig from "./database/config/database.config";
import { MongooseConfigService } from "./database/mongoose-config.service";
import { DirectoryModule } from "./directory/directory.module";
import { FavoritesModule } from "./favorites/favorites.module";
import { HealthModule } from "./health/health.module";
import { MapModule } from "./map/map.module";
import noticesConfig from "./notices/config/notices.config";
import { RateLimitModule } from "./rate-limit/rate-limit.module";
import stationNoticesConfig from "./station-notices/config/station-notices.config";
import { StationsModule } from "./stations/stations.module";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [agentConfig, appConfig, authConfig, clientsConfig, databaseConfig, noticesConfig, stationNoticesConfig],
      // The npm scripts read .env. Were it read here, a test would use the development database and RabbitMQ.
      ignoreEnvFile: true,
    }),
    MongooseModule.forRootAsync({ useClass: MongooseConfigService }),
    RateLimitModule,
    StationsModule,
    MapModule,
    FavoritesModule,
    DirectoryModule,
    HealthModule,
  ],
  // Before the controllers' own guards.
  providers: [{ provide: APP_GUARD, useClass: AgentGuard }],
})
export class AppModule {}
