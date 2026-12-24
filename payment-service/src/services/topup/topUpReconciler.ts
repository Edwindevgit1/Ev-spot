import type { ILogger } from "../../utils/logger";
import type { TopUpService } from "./topUp.service";

/** Runs TopUpService.recover on a timer. */
export class TopUpReconciler {
  private _timer: NodeJS.Timeout | null = null;
  private _running = false;

  constructor(
    private readonly _topUps: Pick<TopUpService, "recover">,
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
      const { finished, failed } = await this._topUps.recover();
      if (finished > 0 || failed > 0) this._log.warn("Top-up sweep", { finished, failed });
    } catch (e) {
      this._log.error("Top-up sweep failed", e);
    } finally {
      this._running = false;
    }
    return true;
  }
}
