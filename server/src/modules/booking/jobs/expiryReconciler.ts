import type { BookingService } from "../services/booking.service.js";
import type { ILogger } from "../../../shared/utils/logger.js";
import { logSweepFailure } from "../../../shared/utils/sweepFailure.js";

/**
 * Closes, on a timer, the bookings nobody answered before their slot began (BookingService.expireStale, which also still
 * runs whenever bookings are read). Without it, a refund waits until somebody happens to look. No new rule: it is the same
 * method. Its closures are conditional updates, so this, a read and another server running it at once close each booking once.
 */
export class ExpiryReconciler {
  private _timer: NodeJS.Timeout | null = null;
  private _running = false;

  constructor(
    private readonly _bookings: Pick<BookingService, "expireStale">,
    private readonly _log: ILogger,
    private readonly _intervalMs: number,
  ) {}

  start(): void {
    if (this._timer || this._intervalMs <= 0) return;
    this._timer = setInterval(() => void this.runOnce(), this._intervalMs);
    this._timer.unref();
  }

  stop(): void {
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
  }

  /** One pass. Never throws: a failure is logged and the next tick tries again. Returns false when a pass was already running. */
  async runOnce(): Promise<boolean> {
    if (this._running) return false;
    this._running = true;
    try {
      await this._bookings.expireStale((f) => logSweepFailure(this._log, f));
    } catch (e) {
      this._log.error("Booking expiry failed", e);
    } finally {
      this._running = false;
    }
    return true;
  }
}
