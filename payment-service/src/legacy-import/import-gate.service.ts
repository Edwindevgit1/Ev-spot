import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../config/config.type";
import { ERROR_CODES } from "../constants/error-codes";
import { COMMON_MESSAGES } from "../constants/messages";
import { PaymentMetaRepository } from "../payments/infrastructure/persistence/payment-meta.repository";
import { AppError } from "../utils/app-error";

/**
 * Plan payments used to live in the old server's database. Until they are here, this service must not serve them: a paying
 * owner would look like one with no plan, and could be charged for the month again.
 */
@Injectable()
export class ImportGateService {
  private readonly logger = new Logger(ImportGateService.name);
  /** The operator says there was never an older database. */
  private readonly noLegacyData: boolean;
  private ready = false;

  constructor(
    private readonly paymentMetaRepository: PaymentMetaRepository,
    configService: ConfigService<AllConfigType>,
  ) {
    this.noLegacyData = configService.getOrThrow("legacy.noLegacyData", { infer: true });
  }

  /** Whether the records are known to be here. For the sweep, which must not act on half of them. */
  async isReady(): Promise<boolean> {
    return this.ready || this.noLegacyData || (await this.paymentMetaRepository.ready());
  }

  /** Throws 503 until the records are known to be here. Once they are, nothing is asked again. */
  async assertReady(): Promise<void> {
    if (this.ready) return;
    if (!(await this.paymentMetaRepository.ready())) {
      if (!this.noLegacyData) {
        this.logger.error("Older plan payments are not known to be here, so none are served. Run: npm run import:server, or set LEGACY_DATA=none if there was never an older database");
        throw new AppError(COMMON_MESSAGES.NOT_IMPORTED, HttpStatus.SERVICE_UNAVAILABLE, ERROR_CODES.NOT_IMPORTED);
      }
      await this.paymentMetaRepository.markReady("fresh");
    }
    this.ready = true;
  }
}
