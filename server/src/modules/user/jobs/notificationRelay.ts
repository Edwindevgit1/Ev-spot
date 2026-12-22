import type { ILogger } from "../../../shared/utils/logger.js";
import type { INotificationService } from "../interfaces/service/INotificationService.js";

/** Hands notices that did not reach the notification service (it was down) over again, on a timer. */
export class NotificationRelay {
  private _timer: NodeJS.Timeout | null = null;
  private _running = false;

  constructor(
    private readonly _notifications: INotificationService,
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

  async runOnce(): Promise<number> {
    if (this._running) return 0;
    this._running = true;
    try {
      return await this._notifications.deliverPending();
    } catch (e) {
      this._log.error("Notification relay pass failed", e);
      return 0;
    } finally {
      this._running = false;
    }
  }
}
