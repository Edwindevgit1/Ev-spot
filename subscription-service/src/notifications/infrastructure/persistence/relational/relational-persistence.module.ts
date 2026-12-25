import { Module } from "@nestjs/common";
import { NotificationOutboxRepository } from "../notification-outbox.repository";
import { NotificationOutboxRelationalRepository } from "./repositories/notification-outbox.repository";

@Module({
  providers: [{ provide: NotificationOutboxRepository, useClass: NotificationOutboxRelationalRepository }],
  exports: [NotificationOutboxRepository],
})
export class RelationalNotificationPersistenceModule {}
