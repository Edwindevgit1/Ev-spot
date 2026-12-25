import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../config/config.type";
import { Mailer } from "./mailer";
import { MemoryMailer } from "./memory.mailer";
import { NotificationServiceMailer } from "./notification-service.mailer";

@Module({
  providers: [
    {
      provide: Mailer,
      inject: [ConfigService],
      // The integration tests read the codes from memory. Everywhere else the notification service sends them (in development
      // it prints them to its terminal).
      useFactory: (configService: ConfigService<AllConfigType>): Mailer =>
        configService.getOrThrow("mailer.kind", { infer: true }) === "memory" ? new MemoryMailer() : new NotificationServiceMailer(configService),
    },
  ],
  exports: [Mailer],
})
export class MailerModule {}
