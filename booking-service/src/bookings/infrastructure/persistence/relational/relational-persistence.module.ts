import { Module } from "@nestjs/common";
import { ClientsModule } from "../../../../clients/clients.module";
import { CollectionsModule } from "../../../../database/collections.module";
import { BookingRequestRepository } from "../booking-request.repository";
import { BookingRepository } from "../booking.repository";
import { bookingRequestEntity } from "./entities/booking-request.entity";
import { bookingEntity } from "./entities/booking.entity";
import { BookingRequestRelationalRepository } from "./repositories/booking-request.repository";
import { BookingRelationalRepository } from "./repositories/booking.repository";

@Module({
  imports: [ClientsModule, CollectionsModule.forFeature([bookingEntity, bookingRequestEntity])],
  providers: [
    { provide: BookingRepository, useClass: BookingRelationalRepository },
    { provide: BookingRequestRepository, useClass: BookingRequestRelationalRepository },
  ],
  exports: [BookingRepository, BookingRequestRepository],
})
export class RelationalBookingPersistenceModule {}
