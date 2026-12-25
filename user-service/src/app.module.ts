import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { MongooseModule } from "@nestjs/mongoose";
import accountNoticesConfig from "./account-notices/config/account-notices.config";
import authConfig from "./auth/config/auth.config";
import { CarsModule } from "./cars/cars.module";
import clientsConfig from "./clients/config/clients.config";
import appConfig from "./config/app.config";
import databaseConfig from "./database/config/database.config";
import { MongooseConfigService } from "./database/mongoose-config.service";
import { HealthModule } from "./health/health.module";
import noticesConfig from "./notices/config/notices.config";
import { RateLimitModule } from "./rate-limit/rate-limit.module";
import { UsersModule } from "./users/users.module";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [accountNoticesConfig, appConfig, authConfig, clientsConfig, databaseConfig, noticesConfig],
      // The npm scripts read .env. Were it read here, a test would use the development database and RabbitMQ.
      ignoreEnvFile: true,
    }),
    MongooseModule.forRootAsync({ useClass: MongooseConfigService }),
    RateLimitModule,
    UsersModule,
    CarsModule,
    HealthModule,
  ],
})
export class AppModule {}
