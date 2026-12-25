import { Module } from "@nestjs/common";
import { NoticesModule } from "../notices/notices.module";
import { HttpNotificationClient } from "./notification/http-notification.client";
import { NotificationClient } from "./notification/notification.client";
import { HttpPaymentClient } from "./payment/http-payment.client";
import { PaymentClient } from "./payment/payment.client";
import { HttpUserClient } from "./user/http-user.client";
import { UserClient } from "./user/user.client";

/** The other EV Spot services this one calls. */
@Module({
  imports: [NoticesModule],
  providers: [
    { provide: UserClient, useClass: HttpUserClient },
    { provide: PaymentClient, useClass: HttpPaymentClient },
    { provide: NotificationClient, useClass: HttpNotificationClient },
  ],
  exports: [UserClient, PaymentClient, NotificationClient],
})
export class ClientsModule {}
