import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../config/config.type";
import { ERROR_CODES } from "../constants/error-codes";
import { COMMON_MESSAGES } from "../constants/messages";
import { AppError } from "../utils/app-error";
import { WalletMetaRepository } from "../wallets/infrastructure/persistence/wallet-meta.repository";

/**
 * Balances used to live in the old server's database. Until they are here, this service must not show or move money: it
 * would show everyone zero, and a top-up made then would stand in the way of bringing the real balance over.
 */
@Injectable()
export class ImportGateService {
  private readonly logger = new Logger(ImportGateService.name);
  private ready = false;

  constructor(
    private readonly walletMetaRepository: WalletMetaRepository,
    private readonly configService: ConfigService<AllConfigType>,
  ) {}

  /** Throws 503 until the wallets are known to be here. Once they are, nothing is asked again. */
  async assertReady(): Promise<void> {
    if (this.ready) return;
    if (!(await this.walletMetaRepository.ready())) {
      if (!this.configService.getOrThrow("legacy.noLegacyData", { infer: true })) {
        this.logger.error("Older wallets are not known to be here, so no balance is served. Run: npm run import:server, or set LEGACY_DATA=none if there was never an older database");
        throw new AppError(COMMON_MESSAGES.NOT_IMPORTED, HttpStatus.SERVICE_UNAVAILABLE, ERROR_CODES.NOT_IMPORTED);
      }
      await this.walletMetaRepository.markReady("fresh");
    }
    this.ready = true;
  }
}
