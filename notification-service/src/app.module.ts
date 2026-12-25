import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { MongooseModule } from "@nestjs/mongoose";
import authConfig from "./auth/config/auth.config";
import clientsConfig from "./clients/config/clients.config";
import appConfig from "./config/app.config";
import databaseConfig from "./database/config/database.config";
import { MongooseConfigService } from "./database/mongoose-config.service";
import { HealthModule } from "./health/health.module";
import { LiveModule } from "./live/live.module";
import mailConfig from "./mail/config/mail.config";
import { MailModule } from "./mail/mail.module";
import noticesConfig from "./notices/config/notices.config";
import { NoticesModule } from "./notices/notices.module";
import { NotificationsModule } from "./notifications/notifications.module";
import { RateLimitModule } from "./rate-limit/rate-limit.module";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig, authConfig, clientsConfig, databaseConfig, mailConfig, noticesConfig],
      // The npm scripts read .env. Were it read here, a test would use the development database and RabbitMQ.
      ignoreEnvFile: true,
    }),
    MongooseModule.forRootAsync({ useClass: MongooseConfigService }),
    RateLimitModule,
    NotificationsModule,
    LiveModule,
    MailModule,
    NoticesModule,
    HealthModule,
  ],
})
export class AppModule {}
