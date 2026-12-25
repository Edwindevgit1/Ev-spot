import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../config/config.type";
import { logSweepFailure } from "../sweeps/sweep-failure";
import { SweepTimer } from "../sweeps/sweep-timer";
import { BookingsService } from "./bookings.service";

/** Cleans up, on a timer, bookings whose fee was given back, and applies the refunds that closures owe (BookingsService.reconcileOrphans). */
@Injectable()
export class OrphanReconcilerService extends SweepTimer {
  constructor(
    private readonly bookingsService: BookingsService,
    configService: ConfigService<AllConfigType>,
  ) {
    super(configService, "Orphan booking sweep failed");
  }

  protected async pass(): Promise<void> {
    const { scanned, voided, failed, refunded = 0 } = await this.bookingsService.reconcileOrphans(undefined, undefined, (f) => logSweepFailure(this.logger, f));
    if (voided > 0 || failed > 0 || refunded > 0) this.logger.warn("Orphan booking sweep", { scanned, voided, failed, refunded });
  }
}
