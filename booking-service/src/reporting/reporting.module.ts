import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { bookingEntity } from "../bookings/infrastructure/persistence/relational/entities/booking.entity";
import { RelationalBookingPersistenceModule } from "../bookings/infrastructure/persistence/relational/relational-persistence.module";
import { ClientsModule } from "../clients/clients.module";
import { CollectionsModule } from "../database/collections.module";
import { walkInEntity } from "../walk-ins/infrastructure/persistence/relational/entities/walk-in.entity";
import { AdminUserBookingsController } from "./admin-user-bookings.controller";
import { InternalBookingController } from "./internal-booking.controller";
import { ReportingOperationsService } from "./reporting-operations.service";

/** What others read of bookings and walk-ins: the payment service for its figures, and an admin for one driver. */
@Module({
  imports: [AuthModule, ClientsModule, RelationalBookingPersistenceModule, CollectionsModule.forFeature([bookingEntity, walkInEntity])],
  controllers: [InternalBookingController, AdminUserBookingsController],
  providers: [ReportingOperationsService],
})
export class ReportingModule {}
