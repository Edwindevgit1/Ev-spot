import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../config/config.type";
import { NotificationsModule } from "../notifications/notifications.module";
import { NotificationsService } from "../notifications/notifications.service";
import { NoticeConsumer } from "./notice.consumer";

/** The other services' notices that come through RabbitMQ. */
@Module({
  imports: [NotificationsModule],
  providers: [
    {
      provide: NoticeConsumer,
      inject: [ConfigService, NotificationsService],
      useFactory: (configService: ConfigService<AllConfigType>, notificationsService: NotificationsService) =>
        new NoticeConsumer(configService.get("notices.rabbitmqUrl", { infer: true }), notificationsService),
    },
  ],
})
export class NoticesModule {}
