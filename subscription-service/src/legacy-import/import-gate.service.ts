import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PaymentClient } from "../clients/payment/payment.client";
import type { AllConfigType } from "../config/config.type";
import { ERROR_CODES } from "../constants/error-codes";
import { AUTH_MESSAGES, COMMON_MESSAGES } from "../constants/messages";
import { AppError } from "../utils/app-error";
import { SubscriptionMetaRepository } from "../subscriptions/infrastructure/persistence/subscription-meta.repository";

/**
 * Plans and subscriptions used to live in the old server's database, and then in the payment service's. Until they are here,
 * this service must not serve them: a paying owner would look like one with no plan, and could be charged for the month again.
 */
@Injectable()
export class ImportGateService {
  private readonly logger = new Logger(ImportGateService.name);
  private ready = false;

  constructor(
    private readonly subscriptionMetaRepository: SubscriptionMetaRepository,
    private readonly configService: ConfigService<AllConfigType>,
    private readonly paymentClient: PaymentClient,
  ) {}

  /** Throws 503 until the records are known to be here. Once they are, nothing is asked again. */
  async assertReady(): Promise<void> {
    if (this.ready) return;
    if (!(await this.subscriptionMetaRepository.ready())) {
      const noLegacyData = this.configService.getOrThrow("legacy.noLegacyData", { infer: true });
      // The payment service says how many plans it still holds itself, from when it had them.
      const inPayments = noLegacyData ? await this.ask(() => this.paymentClient.legacyPlanCount()) : 0;
      if (!noLegacyData || inPayments > 0) {
        this.logger.error("Older plans are not known to be here, so none are served. Run: npm run import:server, or set LEGACY_DATA=none if there was never an older database", {
          paymentService: inPayments,
        });
        throw new AppError(COMMON_MESSAGES.NOT_IMPORTED, HttpStatus.SERVICE_UNAVAILABLE, ERROR_CODES.NOT_IMPORTED);
      }
      await this.subscriptionMetaRepository.markReady("fresh");
    }
    this.ready = true;
  }

  private async ask(count: () => Promise<number>): Promise<number> {
    try {
      return await count();
    } catch (e) {
      this.logger.warn("Could not ask the payment service about older plans", { reason: (e as Error).message });
      throw new AppError(AUTH_MESSAGES.UPSTREAM_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE, ERROR_CODES.UPSTREAM_UNAVAILABLE);
    }
  }
}
