import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { AuthModule } from "../auth/auth.module";
import { ClientsModule } from "../clients/clients.module";
import type { AllConfigType } from "../config/config.type";
import { LegacyImportModule } from "../legacy-import/legacy-import.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { AdminPaymentsController } from "./admin-payments.controller";
import { CommissionService } from "./commission.service";
import { PaymentGateway } from "./gateway/payment.gateway";
import { SignedPaymentGateway } from "./gateway/signed-payment.gateway";
import { DocumentPaymentPersistenceModule } from "./infrastructure/persistence/document/document-persistence.module";
import { InternalPaymentController } from "./internal-payment.controller";
import { OwnerPaymentsController } from "./owner-payments.controller";
import { PaymentOperationsService } from "./payment-operations.service";
import { PaymentWebhookController } from "./payment-webhook.controller";
import { PlanPaymentsService } from "./plan-payments.service";
import { WalletPlanPaymentsService } from "./wallet-plan-payments.service";
import { WalletPlanSweepService } from "./wallet-plan-sweep.service";

@Module({
  imports: [AuthModule, ClientsModule, LegacyImportModule, NotificationsModule, DocumentPaymentPersistenceModule],
  controllers: [OwnerPaymentsController, AdminPaymentsController, PaymentWebhookController, InternalPaymentController],
  providers: [
    PlanPaymentsService,
    WalletPlanPaymentsService,
    WalletPlanSweepService,
    CommissionService,
    PaymentOperationsService,
    {
      provide: PaymentGateway,
      inject: [ConfigService],
      useFactory: (configService: ConfigService<AllConfigType>) => new SignedPaymentGateway(configService.getOrThrow("payments", { infer: true }).gatewaySecret),
    },
  ],
})
export class PaymentsModule {}
