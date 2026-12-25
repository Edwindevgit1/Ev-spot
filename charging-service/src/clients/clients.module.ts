import { Module } from "@nestjs/common";
import { BookingClient } from "./booking/booking.client";
import { HttpBookingClient } from "./booking/http-booking.client";
import { HttpUserClient } from "./user/http-user.client";
import { UserClient } from "./user/user.client";

/** The other EV Spot services this one calls. */
@Module({
  providers: [
    { provide: UserClient, useClass: HttpUserClient },
    { provide: BookingClient, useClass: HttpBookingClient },
  ],
  exports: [UserClient, BookingClient],
})
export class ClientsModule {}
