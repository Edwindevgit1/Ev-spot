import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../config/config.type";
import { TopUpsService } from "./top-ups.service";

/** Finishes top-ups that nobody reported, or that stopped half way, on a timer. */
@Injectable()
export class TopUpSweepService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(TopUpSweepService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly topUpsService: TopUpsService,
    private readonly configService: ConfigService<AllConfigType>,
  ) {}

  onApplicationBootstrap(): void {
    const intervalMs = this.configService.getOrThrow("payments.sweepIntervalMs", { infer: true });
    if (this.timer || intervalMs <= 0) return;
    this.timer = setInterval(() => void this.runOnce(), intervalMs);
    this.timer.unref();
  }

  beforeApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One pass. Never throws. Returns false when a pass was already running. */
  async runOnce(): Promise<boolean> {
    if (this.running) return false;
    this.running = true;
    try {
      const { finished, failed } = await this.topUpsService.recover();
      if (finished > 0 || failed > 0) this.logger.warn("Top-up sweep", { finished, failed });
    } catch (e) {
      this.logger.error("Top-up sweep failed", e);
    } finally {
      this.running = false;
    }
    return true;
  }
}
