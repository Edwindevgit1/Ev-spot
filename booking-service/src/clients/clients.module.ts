import { Module } from "@nestjs/common";
import { NoticesModule } from "../notices/notices.module";
import { CarClient } from "./car/car.client";
import { HttpCarClient } from "./car/http-car.client";
import { CommissionClient } from "./commission/commission.client";
import { HttpCommissionClient } from "./commission/http-commission.client";
import { HttpNotificationClient } from "./notification/http-notification.client";
import { NotificationClient } from "./notification/notification.client";
import { HttpStationClient } from "./station/http-station.client";
import { StationClient } from "./station/station.client";
import { HttpSubscriptionClient } from "./subscription/http-subscription.client";
import { SubscriptionClient } from "./subscription/subscription.client";
import { CustomerDirectoryService } from "./user/customer-directory.service";
import { HttpUserClient } from "./user/http-user.client";
import { UserClient } from "./user/user.client";
import { HttpWalletClient } from "./wallet/http-wallet.client";
import { WalletClient } from "./wallet/wallet.client";

/** The other EV Spot services this one calls. */
@Module({
  imports: [NoticesModule],
  providers: [
    { provide: UserClient, useClass: HttpUserClient },
    { provide: CarClient, useClass: HttpCarClient },
    { provide: StationClient, useClass: HttpStationClient },
    { provide: WalletClient, useClass: HttpWalletClient },
    { provide: CommissionClient, useClass: HttpCommissionClient },
    { provide: SubscriptionClient, useClass: HttpSubscriptionClient },
    { provide: NotificationClient, useClass: HttpNotificationClient },
    CustomerDirectoryService,
  ],
  exports: [UserClient, CarClient, StationClient, WalletClient, CommissionClient, SubscriptionClient, NotificationClient, CustomerDirectoryService],
})
export class ClientsModule {}
