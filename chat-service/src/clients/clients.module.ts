import { Module } from "@nestjs/common";
import { NoticesModule } from "../notices/notices.module";
import { BookingClient } from "./booking/booking.client";
import { HttpBookingClient } from "./booking/http-booking.client";
import { HttpNotificationClient } from "./notification/http-notification.client";
import { NotificationClient } from "./notification/notification.client";
import { HttpUserClient } from "./user/http-user.client";
import { UserClient } from "./user/user.client";

/** The other EV Spot services this one calls. */
@Module({
  imports: [NoticesModule],
  providers: [
    { provide: BookingClient, useClass: HttpBookingClient },
    { provide: NotificationClient, useClass: HttpNotificationClient },
    { provide: UserClient, useClass: HttpUserClient },
  ],
  exports: [BookingClient, NotificationClient, UserClient],
})
export class ClientsModule {}
