import { type BeforeApplicationShutdown, Logger, type OnApplicationBootstrap } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../config/config.type";
import type { SweepLogger } from "./sweep-failure";

/**
 * Runs a sweep on a timer, in this process. There is no other scheduler in the service, and none is needed: a sweep keeps no
 * state of its own (what to finish is found from the records, which survive a restart), and every step it takes is a
 * conditional update, so several instances running it at once are safe. A pass that is still going when the next tick arrives
 * is skipped, not overlapped. The timer never keeps the process alive.
 */
export abstract class SweepTimer implements OnApplicationBootstrap, BeforeApplicationShutdown {
  protected readonly logger: SweepLogger = new Logger(this.constructor.name);
  private readonly intervalMs: number;
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  protected constructor(
    configService: ConfigService<AllConfigType>,
    /** What the log says when a whole pass fails. */
    private readonly failed: string,
  ) {
    this.intervalMs = configService.getOrThrow("sweeps.intervalMs", { infer: true });
  }

  protected abstract pass(): Promise<void>;

  onApplicationBootstrap(): void {
    if (this.timer || this.intervalMs <= 0) return;
    this.timer = setInterval(() => void this.runOnce(), this.intervalMs);
    this.timer.unref();
  }

  beforeApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One pass. Never throws: a failure is logged and the next tick tries again. Returns false when a pass was already running. */
  async runOnce(): Promise<boolean> {
    if (this.running) return false;
    this.running = true;
    try {
      await this.pass();
    } catch (e) {
      this.logger.error(this.failed, e);
    } finally {
      this.running = false;
    }
    return true;
  }
}
