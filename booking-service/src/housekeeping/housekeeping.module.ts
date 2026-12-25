import { Module } from "@nestjs/common";
import { RelationalBookingPersistenceModule } from "../bookings/infrastructure/persistence/relational/relational-persistence.module";
import { RelationalNotificationPersistenceModule } from "../notifications/infrastructure/persistence/relational/relational-persistence.module";
import { HousekeepingService } from "./housekeeping.service";

@Module({
  imports: [RelationalBookingPersistenceModule, RelationalNotificationPersistenceModule],
  providers: [HousekeepingService],
})
export class HousekeepingModule {}
