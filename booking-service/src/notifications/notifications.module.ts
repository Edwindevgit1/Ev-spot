import { Module } from "@nestjs/common";
import { ClientsModule } from "../clients/clients.module";
import { RelationalNotificationPersistenceModule } from "./infrastructure/persistence/relational/relational-persistence.module";
import { NotificationRelayService } from "./notification-relay.service";
import { NotificationsService } from "./notifications.service";

@Module({
  imports: [ClientsModule, RelationalNotificationPersistenceModule],
  providers: [NotificationsService, NotificationRelayService],
  exports: [NotificationsService, RelationalNotificationPersistenceModule],
})
export class NotificationsModule {}
