import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../config/config.type";
import { NoNoticePublisher, NoticePublisher } from "./notice.publisher";
import { RabbitMqNoticePublisher } from "./rabbitmq-notice.publisher";

@Module({
  providers: [
    {
      provide: NoticePublisher,
      inject: [ConfigService],
      useFactory: (configService: ConfigService<AllConfigType>): NoticePublisher => {
        const url = configService.get("notices.rabbitmqUrl", { infer: true });
        return url ? new RabbitMqNoticePublisher(url, "subscription") : new NoNoticePublisher();
      },
    },
  ],
  exports: [NoticePublisher],
})
export class NoticesModule {}
