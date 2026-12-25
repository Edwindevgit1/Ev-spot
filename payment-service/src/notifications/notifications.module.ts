import { Module } from "@nestjs/common";
import { ClientsModule } from "../clients/clients.module";
import { DocumentNotificationPersistenceModule } from "./infrastructure/persistence/document/document-persistence.module";
import { NotificationRelayService } from "./notification-relay.service";
import { NotificationsService } from "./notifications.service";

@Module({
  imports: [ClientsModule, DocumentNotificationPersistenceModule],
  providers: [NotificationsService, NotificationRelayService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
