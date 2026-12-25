import { ConfigService } from "@nestjs/config";
import type { SubscriptionClient } from "../../src/clients/subscription/subscription.client";
import type { WalletClient } from "../../src/clients/wallet/wallet.client";
import type { NotificationsService } from "../../src/notifications/notifications.service";
import type { PaymentRepository } from "../../src/payments/infrastructure/persistence/payment.repository";
import { type PaymentStep, WalletPlanPaymentsService } from "../../src/payments/wallet-plan-payments.service";

/** Plan payments as another process would run them, telling nobody. `onStep` is called between the steps, to stop or hold one there. */
export class SteppedPlanPayments extends WalletPlanPaymentsService {
  constructor(
    paymentRepository: PaymentRepository,
    walletClient: WalletClient,
    subscriptionClient: SubscriptionClient,
    private readonly onStep: (step: PaymentStep, paymentId: string) => Promise<void> = async () => undefined,
  ) {
    super(paymentRepository, walletClient, subscriptionClient, { notify: async () => undefined } as unknown as NotificationsService);
  }

  protected override async step(step: PaymentStep, paymentId: string): Promise<void> {
    await this.onStep(step, paymentId);
  }
}

/** The configuration of a service made by a test: whether payments are pretend money. */
export const paymentsConfig = (simulated: boolean) => new ConfigService({ payments: { simulated } });
