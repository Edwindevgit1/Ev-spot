import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { RelationalWalkInPersistenceModule } from "../walk-ins/infrastructure/persistence/relational/relational-persistence.module";
import { ClientsModule } from "../clients/clients.module";
import { EnergyPaymentsModule } from "../energy-payments/energy-payments.module";
import { LegacyImportModule } from "../legacy-import/legacy-import.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { BookingsController } from "./bookings.controller";
import { BookingsService } from "./bookings.service";
import { ExpiryReconcilerService } from "./expiry-reconciler.service";
import { HoldReconcilerService } from "./hold-reconciler.service";
import { RelationalBookingPersistenceModule } from "./infrastructure/persistence/relational/relational-persistence.module";
import { OrphanReconcilerService } from "./orphan-reconciler.service";
import { OwnerBookingsController } from "./owner-bookings.controller";
import { OwnerBookingsService } from "./owner-bookings.service";

@Module({
  imports: [AuthModule, ClientsModule, EnergyPaymentsModule, LegacyImportModule, NotificationsModule, RelationalBookingPersistenceModule, RelationalWalkInPersistenceModule],
  controllers: [BookingsController, OwnerBookingsController],
  providers: [BookingsService, OwnerBookingsService, ExpiryReconcilerService, HoldReconcilerService, OrphanReconcilerService],
  exports: [BookingsService, OwnerBookingsService, RelationalBookingPersistenceModule],
})
export class BookingsModule {}
