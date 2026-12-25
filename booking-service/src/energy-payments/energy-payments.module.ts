import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { bookingEntity } from "../bookings/infrastructure/persistence/relational/entities/booking.entity";
import { ClientsModule } from "../clients/clients.module";
import { CollectionsModule } from "../database/collections.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { walkInEntity } from "../walk-ins/infrastructure/persistence/relational/entities/walk-in.entity";
import { AdminPaymentsController } from "./admin-payments.controller";
import { EnergyPaymentReconcilerService } from "./energy-payment-reconciler.service";
import { EnergyPaymentService } from "./energy-payment.service";
import { PaymentAttentionService } from "./payment-attention.service";
import { sessionAdaptersProvider } from "./session-adapters";
import { StuckPaymentService } from "./stuck-payment.service";

/** Paying for the energy of a booking or a walk-in, and paying its owner. Both kinds of session go through the same steps. */
@Module({
  imports: [AuthModule, ClientsModule, NotificationsModule, CollectionsModule.forFeature([bookingEntity, walkInEntity])],
  controllers: [AdminPaymentsController],
  providers: [sessionAdaptersProvider, EnergyPaymentService, StuckPaymentService, PaymentAttentionService, EnergyPaymentReconcilerService],
  exports: [EnergyPaymentService, StuckPaymentService],
})
export class EnergyPaymentsModule {}
