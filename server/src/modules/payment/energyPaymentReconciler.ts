import type { ILogger } from "../../shared/utils/logger.js";
import { logSweepFailure } from "../../shared/utils/sweepFailure.js";
import type { EnergyPaymentService } from "./energyPayment.service.js";

/**
 * Runs the energy payment sweep on a timer, in this process, the way OrphanReconciler runs the orphan sweep. It keeps no state of
 * its own (what to finish is found from the sessions and the wallet's markers, which survive a restart), every step it takes is
 * repeatable, and a pass that is still going when the next tick arrives is skipped. The timer never keeps the process alive.
 */
export class EnergyPaymentReconciler {
  private _timer: NodeJS.Timeout | null = null;
  private _running = false;

  constructor(
    private readonly _payments: Pick<EnergyPaymentService, "sweep">,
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
      const { resumed, released, payouts, failed } = await this._payments.sweep((f) => logSweepFailure(this._log, f));
      if (resumed > 0 || released > 0 || payouts > 0 || failed > 0) this._log.warn("Energy payment sweep", { resumed, released, payouts, failed });
    } catch (e) {
      this._log.error("Energy payment sweep failed", e);
    } finally {
      this._running = false;
    }
    return true;
  }
}
