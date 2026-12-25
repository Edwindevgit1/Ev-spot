import { Module } from "@nestjs/common";
import { CollectionsModule } from "../../../../database/collections.module";
import { NotificationOutboxRepository } from "../notification-outbox.repository";
import { notificationOutboxEntity } from "./entities/notification-outbox.entity";
import { NotificationOutboxRelationalRepository } from "./repositories/notification-outbox.repository";

@Module({
  imports: [CollectionsModule.forFeature([notificationOutboxEntity])],
  providers: [{ provide: NotificationOutboxRepository, useClass: NotificationOutboxRelationalRepository }],
  exports: [NotificationOutboxRepository],
})
export class RelationalNotificationPersistenceModule {}
