import { Module } from "@nestjs/common";
import { NoticesModule } from "../notices/notices.module";
import { HttpNotificationClient } from "./notification/http-notification.client";
import { NotificationClient } from "./notification/notification.client";
import { OsrmRoutingClient } from "./routing/osrm-routing.client";
import { RoutingClient } from "./routing/routing.client";
import { HttpSubscriptionClient } from "./subscription/http-subscription.client";
import { SubscriptionClient } from "./subscription/subscription.client";
import { HttpUserClient } from "./user/http-user.client";
import { UserClient } from "./user/user.client";

/** The other EV Spot services this one calls, and the routing server. */
@Module({
  imports: [NoticesModule],
  providers: [
    { provide: NotificationClient, useClass: HttpNotificationClient },
    { provide: RoutingClient, useClass: OsrmRoutingClient },
    { provide: SubscriptionClient, useClass: HttpSubscriptionClient },
    { provide: UserClient, useClass: HttpUserClient },
  ],
  exports: [NotificationClient, RoutingClient, SubscriptionClient, UserClient],
})
export class ClientsModule {}
