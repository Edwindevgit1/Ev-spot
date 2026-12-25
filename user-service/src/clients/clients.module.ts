import { Module } from "@nestjs/common";
import { NoticesModule } from "../notices/notices.module";
import { AuthClient } from "./auth/auth.client";
import { HttpAuthClient } from "./auth/http-auth.client";
import { HttpNotificationClient } from "./notification/http-notification.client";
import { NotificationClient } from "./notification/notification.client";

/** The other EV Spot services this one calls. */
@Module({
  imports: [NoticesModule],
  providers: [
    { provide: AuthClient, useClass: HttpAuthClient },
    { provide: NotificationClient, useClass: HttpNotificationClient },
  ],
  exports: [AuthClient, NotificationClient],
})
export class ClientsModule {}
