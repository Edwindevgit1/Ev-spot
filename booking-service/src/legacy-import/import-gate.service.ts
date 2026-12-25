import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../config/config.type";
import { BookingMetaRepository } from "./infrastructure/persistence/booking-meta.repository";

/**
 * Bookings used to live in the old server's database. A booking fee the wallet holds for one that has not been brought
 * over looks abandoned: there is no booking here for it, so the sweep would give the money back. Until the older bookings
 * are known to be here, no held fee is swept.
 */
@Injectable()
export class ImportGateService {
  private readonly logger = new Logger(ImportGateService.name);
  /** The operator says there was never an older database. */
  private readonly noLegacyData: boolean;
  private ready = false;
  private warned = false;

  constructor(
    private readonly bookingMetaRepository: BookingMetaRepository,
    configService: ConfigService<AllConfigType>,
  ) {
    this.noLegacyData = configService.getOrThrow("legacy.noLegacyData", { infer: true });
  }

  async isReady(): Promise<boolean> {
    if (this.ready) return true;
    if (!(await this.bookingMetaRepository.isReady())) {
      if (!this.noLegacyData) {
        if (!this.warned) this.logger.warn("Held booking fees are not swept: run `npm run import:server`, or set LEGACY_DATA=none if there was never an older database");
        this.warned = true;
        return false;
      }
      await this.bookingMetaRepository.markReady("fresh");
    }
    return (this.ready = true);
  }
}
