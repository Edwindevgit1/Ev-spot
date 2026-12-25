import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { LiveModule } from "../live/live.module";
import { DocumentNotificationPersistenceModule } from "./infrastructure/persistence/document/document-persistence.module";
import { InternalNotificationsController } from "./internal-notifications.controller";
import { NotificationsController } from "./notifications.controller";
import { NotificationsService } from "./notifications.service";

@Module({
  imports: [AuthModule, DocumentNotificationPersistenceModule, LiveModule],
  controllers: [InternalNotificationsController, NotificationsController],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
