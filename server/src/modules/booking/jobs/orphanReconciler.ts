import type { BookingService } from "../services/booking.service.js";
import type { ILogger } from "../../../shared/utils/logger.js";
import { logSweepFailure } from "../../../shared/utils/sweepFailure.js";

/**
 * Runs the orphan sweep on a timer, in this process. There is no other scheduler in the app, and none is needed: the sweep
 * keeps no state of its own (what to clean is found from the bookings and the wallet entries, which survive a restart), and
 * every void is one conditional update, so several instances running it at once, or one running it twice, are safe. A
 * run that is still going when the next tick arrives is skipped, not overlapped. The timer never keeps the process alive.
 */
export class OrphanReconciler {
  private _timer: NodeJS.Timeout | null = null;
  private _running = false;

  constructor(
    private readonly _bookings: Pick<BookingService, "reconcileOrphans">,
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
      const { scanned, voided, failed, refunded = 0 } = await this._bookings.reconcileOrphans(undefined, undefined, (f) => logSweepFailure(this._log, f));
      if (voided > 0 || failed > 0 || refunded > 0) this._log.warn("Orphan booking sweep", { scanned, voided, failed, refunded });
    } catch (e) {
      this._log.error("Orphan booking sweep failed", e);
    } finally {
      this._running = false;
    }
    return true;
  }
}
