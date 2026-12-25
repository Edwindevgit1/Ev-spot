import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { MongooseModule } from "@nestjs/mongoose";
import { AuthModule } from "./auth/auth.module";
import authConfig from "./auth/config/auth.config";
import clientsConfig from "./clients/config/clients.config";
import appConfig from "./config/app.config";
import databaseConfig from "./database/config/database.config";
import { MongooseConfigService } from "./database/mongoose-config.service";
import { HealthModule } from "./health/health.module";
import mailerConfig from "./mailer/config/mailer.config";
import { RateLimitModule } from "./rate-limit/rate-limit.module";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig, authConfig, clientsConfig, databaseConfig, mailerConfig],
      // The npm scripts read .env. Were it read here, a test would use the development database.
      ignoreEnvFile: true,
    }),
    MongooseModule.forRootAsync({ useClass: MongooseConfigService }),
    RateLimitModule,
    AuthModule,
    HealthModule,
  ],
})
export class AppModule {}
