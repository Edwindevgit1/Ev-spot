import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { AuthModule } from "../auth/auth.module";
import { ClientsModule } from "../clients/clients.module";
import type { AllConfigType } from "../config/config.type";
import { NotificationsModule } from "../notifications/notifications.module";
import { DocumentPaymentPersistenceModule } from "../payments/infrastructure/persistence/document/document-persistence.module";
import { RazorpayTopUpGateway } from "./gateway/razorpay-top-up.gateway";
import { TopUpGateway } from "./gateway/top-up.gateway";
import { DocumentTopUpPersistenceModule } from "./infrastructure/persistence/document/document-persistence.module";
import { TopUpSweepService } from "./top-up-sweep.service";
import { TopUpWebhookController } from "./top-up-webhook.controller";
import { TopUpsController } from "./top-ups.controller";
import { TopUpsService } from "./top-ups.service";

@Module({
  imports: [AuthModule, ClientsModule, NotificationsModule, DocumentPaymentPersistenceModule, DocumentTopUpPersistenceModule],
  controllers: [TopUpsController, TopUpWebhookController],
  providers: [
    TopUpsService,
    TopUpSweepService,
    {
      provide: TopUpGateway,
      inject: [ConfigService],
      useFactory: (configService: ConfigService<AllConfigType>): TopUpGateway | null => {
        const { razorpay, razorpayApiUrl } = configService.getOrThrow("topUps", { infer: true });
        return razorpay ? new RazorpayTopUpGateway(razorpay.keyId, razorpay.keySecret, razorpay.webhookSecret, razorpayApiUrl) : null;
      },
    },
  ],
})
export class TopUpsModule {}
