import type { ILogger } from "../../../shared/utils/logger.js";
import type { WalletPlanPayments } from "./walletPlanPayments.js";

/** Runs WalletPlanPayments.recover on a timer, the way EnergyPaymentReconciler runs its sweep. */
export class WalletPlanReconciler {
  private _timer: NodeJS.Timeout | null = null;
  private _running = false;

  constructor(
    private readonly _payments: Pick<WalletPlanPayments, "recover">,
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

  /** One pass. Never throws. Returns false when a pass was already running. */
  async runOnce(): Promise<boolean> {
    if (this._running) return false;
    this._running = true;
    try {
      const { finished, failed } = await this._payments.recover();
      if (finished > 0 || failed > 0) this._log.warn("Wallet plan payment sweep", { finished, failed });
    } catch (e) {
      this._log.error("Wallet plan payment sweep failed", e);
    } finally {
      this._running = false;
    }
    return true;
  }
}
