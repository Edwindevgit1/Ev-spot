import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { RelationalBookingPersistenceModule } from "../bookings/infrastructure/persistence/relational/relational-persistence.module";
import { ClientsModule } from "../clients/clients.module";
import { RelationalWalkInPersistenceModule } from "../walk-ins/infrastructure/persistence/relational/relational-persistence.module";
import { AvailabilityController } from "./availability.controller";
import { AvailabilityService } from "./availability.service";

@Module({
  imports: [AuthModule, ClientsModule, RelationalBookingPersistenceModule, RelationalWalkInPersistenceModule],
  controllers: [AvailabilityController],
  providers: [AvailabilityService],
})
export class AvailabilityModule {}
