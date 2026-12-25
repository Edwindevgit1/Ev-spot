import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { RelationalBookingPersistenceModule } from "../bookings/infrastructure/persistence/relational/relational-persistence.module";
import { ClientsModule } from "../clients/clients.module";
import { EnergyPaymentsModule } from "../energy-payments/energy-payments.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { RelationalWalkInPersistenceModule } from "./infrastructure/persistence/relational/relational-persistence.module";
import { OwnerWalkInsController } from "./owner-walk-ins.controller";
import { OwnerWalkInsService } from "./owner-walk-ins.service";
import { WalkInsController } from "./walk-ins.controller";
import { WalkInsService } from "./walk-ins.service";

@Module({
  imports: [AuthModule, ClientsModule, EnergyPaymentsModule, NotificationsModule, RelationalBookingPersistenceModule, RelationalWalkInPersistenceModule],
  controllers: [WalkInsController, OwnerWalkInsController],
  providers: [WalkInsService, OwnerWalkInsService],
  exports: [OwnerWalkInsService, RelationalWalkInPersistenceModule],
})
export class WalkInsModule {}
