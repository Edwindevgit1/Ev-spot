import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../config/config.type";
import { logSweepFailure } from "../sweeps/sweep-failure";
import { SweepTimer } from "../sweeps/sweep-timer";
import { BookingsService } from "./bookings.service";

/**
 * Closes, on a timer, the bookings nobody answered before their slot began (BookingsService.expireStale, which also still
 * runs whenever bookings are read). Without it, a refund waits until somebody happens to look. No new rule: it is the same
 * method. Its closures are conditional updates, so this, a read and another server running it at once close each booking once.
 */
@Injectable()
export class ExpiryReconcilerService extends SweepTimer {
  constructor(
    private readonly bookingsService: BookingsService,
    configService: ConfigService<AllConfigType>,
  ) {
    super(configService, "Booking expiry failed");
  }

  protected async pass(): Promise<void> {
    await this.bookingsService.expireStale((f) => logSweepFailure(this.logger, f));
    await this.bookingsService.noticeOverruns();
    await this.bookingsService.cancelForOfflineStations((f) => logSweepFailure(this.logger, f));
  }
}
