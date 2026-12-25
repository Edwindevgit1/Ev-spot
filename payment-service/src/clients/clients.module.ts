import { Module } from "@nestjs/common";
import { NoticesModule } from "../notices/notices.module";
import { BookingClient } from "./booking/booking.client";
import { HttpBookingClient } from "./booking/http-booking.client";
import { HttpNotificationClient } from "./notification/http-notification.client";
import { NotificationClient } from "./notification/notification.client";
import { HttpStationClient } from "./station/http-station.client";
import { StationClient } from "./station/station.client";
import { HttpSubscriptionClient } from "./subscription/http-subscription.client";
import { SubscriptionClient } from "./subscription/subscription.client";
import { HttpUserClient } from "./user/http-user.client";
import { UserClient } from "./user/user.client";
import { HttpWalletClient } from "./wallet/http-wallet.client";
import { WalletClient } from "./wallet/wallet.client";

/** The other EV Spot services this one calls. */
@Module({
  imports: [NoticesModule],
  providers: [
    { provide: UserClient, useClass: HttpUserClient },
    { provide: WalletClient, useClass: HttpWalletClient },
    { provide: SubscriptionClient, useClass: HttpSubscriptionClient },
    { provide: StationClient, useClass: HttpStationClient },
    { provide: BookingClient, useClass: HttpBookingClient },
    { provide: NotificationClient, useClass: HttpNotificationClient },
  ],
  exports: [UserClient, WalletClient, SubscriptionClient, StationClient, BookingClient, NotificationClient],
})
export class ClientsModule {}
